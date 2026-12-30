import type { Pool } from "pg";
import {
  formatDbConnectError,
  getDatabaseConnectionDiagnostics,
  listPublicTables,
} from "@workspace/db";
import { logger } from "./logger.js";
import { ensureModelUsageTable } from "./model-usage.js";
import { applyOneTimeCreditGrants } from "./one-time-credit-grants.js";
import { sendTelegramAlert } from "./telegram-alert.js";

export type DbInitStatus = "pending" | "ready" | "failed";

let status: DbInitStatus = "pending";
let lastError: unknown;

const DB_PING_TIMEOUT_MS = 10_000;
const MIGRATIONS_TIMEOUT_MS = 30_000;
const MAX_WAIT_ATTEMPTS = 12;
const WAIT_DELAY_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]);
}

export function getDbInitStatus(): DbInitStatus {
  return status;
}

export function getDbInitError(): unknown {
  return lastError;
}

/** После listen: ping БД + runDbMigrations, без блокировки HTTP bind. */
export function startDbInitInBackground(
  pool: Pool | null,
  runMigrations: (pool: Pool) => Promise<void>,
): void {
  const diag = getDatabaseConnectionDiagnostics();

  if (!pool) {
    status = "failed";
    lastError = new Error("DATABASE_URL not configured");
    logger.error(
      {
        env: diag.env,
        hint: "Set DATABASE_URL=${{Postgres.DATABASE_URL}} on the API service (not only on Postgres plugin)",
      },
      "Database init skipped: no connection pool",
    );
    return;
  }

  logger.info(
    {
      env: diag.env,
      db: diag.target,
      urlSource: diag.source,
    },
    "Database init started (background)",
  );

  if (diag.target?.parseError) {
    logger.error(
      { parseError: diag.target.parseError, urlSource: diag.source },
      "DATABASE_URL is set but could not be parsed — check reference/expansion in Railway",
    );
  }

  void (async () => {
    for (let attempt = 1; attempt <= MAX_WAIT_ATTEMPTS; attempt++) {
      try {
        await withTimeout(pool.query("SELECT 1"), DB_PING_TIMEOUT_MS, "DB ping");
        logger.info({ attempt, db: diag.target }, "Database is reachable");
        break;
      } catch (err) {
        lastError = err;
        const connectError = formatDbConnectError(err);
        logger.warn(
          {
            attempt,
            maxAttempts: MAX_WAIT_ATTEMPTS,
            connectError,
            db: diag.target,
          },
          "Database not reachable yet",
        );
        if (attempt >= MAX_WAIT_ATTEMPTS) {
          status = "failed";
          logger.error(
            {
              connectError,
              db: diag.target,
              env: diag.env,
            },
            "Database init failed: ping exhausted",
          );
          return;
        }
        await new Promise((r) => setTimeout(r, WAIT_DELAY_MS));
      }
    }

    try {
      await withTimeout(runMigrations(pool), MIGRATIONS_TIMEOUT_MS, "DB migrations");
      try {
        await withTimeout(ensureModelUsageTable(pool), MIGRATIONS_TIMEOUT_MS, "Model usage table");
      } catch {
        logger.warn("Could not initialize daily model usage table");
      }
      status = "ready";
      lastError = undefined;
      const tables = await listPublicTables(pool);
      logger.info(
        { db: diag.target, tables, usersExists: tables.includes("users") },
        "Database migrations complete",
      );

      // Isolated staging must never restore a backup, grant real credits or start notification jobs.
      if (process.env.ASTROBOT_STAGING === "1") return;

      // Detect wipe / brand-new empty prod DB early (Telegram if configured).
      if (process.env.NODE_ENV === "production" && tables.includes("users")) {
        try {
          const usersCount = await pool.query<{ n: number }>(
            "SELECT COUNT(*)::int AS n FROM users",
          );
          const paymentsCount = tables.includes("payments")
            ? await pool.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM payments")
            : { rows: [{ n: 0 }] };
          const nUsers = usersCount.rows[0]?.n ?? 0;
          const nPayments = paymentsCount.rows[0]?.n ?? 0;
          if (nUsers === 0 && nPayments === 0) {
            logger.error(
              { nUsers, nPayments },
              "Production database is empty after migrations — possible wipe or new DATABASE_URL",
            );
            void sendTelegramAlert(
              "Пустая production БД",
              "После старта users=0 и payments=0. Пробую авто-restore из object storage, если включён.",
              { endpoint: "db-init", extra: "ALERT_ON_EMPTY_DB" },
            );

            try {
              const {
                autoRestoreEnabled,
                restoreLatestLogicalBackup,
              } = await import("./logical-backup-restore.js");
              if (autoRestoreEnabled()) {
                const restored = await restoreLatestLogicalBackup(pool);
                if (restored.ok) {
                  logger.info({ restored }, "Auto-restored production DB from logical backup");
                } else {
                  logger.error({ restored }, "Auto-restore skipped or failed");
                }
              }
            } catch (restoreErr) {
              logger.error({ err: restoreErr }, "Auto-restore threw");
            }
          }
        } catch (countErr) {
          logger.warn({ err: countErr }, "Failed to count users for empty-DB check");
        }
      }

      try {
        await applyOneTimeCreditGrants(pool);
      } catch (grantErr) {
        logger.warn({ err: grantErr }, "One-time credit grants failed");
      }

      try {
        const { startSupportIntakeRetryPoller } = await import("./support-intake-queue.js");
        startSupportIntakeRetryPoller();
      } catch (err) {
        logger.warn({ err }, "Failed to start support intake retry poller");
      }

      try {
        const { startLogicalBackupScheduler } = await import("./logical-backup-scheduler.js");
        startLogicalBackupScheduler();
      } catch (err) {
        logger.warn({ err }, "Failed to start logical backup scheduler");
      }

      try {
        const { startOpenRouterBalanceAlerts } = await import("./openrouter-balance-alert.js");
        startOpenRouterBalanceAlerts();
      } catch (err) {
        logger.warn({ err }, "Failed to start OpenRouter balance alerts");
      }
    } catch (err) {
      lastError = err;
      status = "failed";
      logger.error(
        {
          connectError: formatDbConnectError(err),
          db: diag.target,
        },
        "Database migrations failed",
      );
    }
  })();
}
