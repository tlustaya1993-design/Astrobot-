import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Pool } from "pg";
import { pool } from "@workspace/db";
import { createLogicalBackupPayload, gzipLogicalBackup } from "./logical-backup.js";
import { describeR2Config, isR2Configured } from "./r2-upload.js";
import { logger } from "./logger.js";
import { sendTelegramAlert } from "./telegram-alert.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 45_000;

let started = false;
let running = false;
let lastSuccessAt: string | null = null;
let lastErrorAt: string | null = null;
let lastErrorMessage: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function backupsEnabled(): boolean {
  const raw = process.env.LOGICAL_BACKUP_ENABLED?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return false;
  // Default on in production when R2 is configured.
  if (process.env.NODE_ENV === "production") return true;
  return raw === "1" || raw === "true" || raw === "on";
}

function intervalMs(): number {
  const n = Number.parseInt(process.env.LOGICAL_BACKUP_INTERVAL_MS ?? "", 10);
  if (Number.isFinite(n) && n >= 60 * 60 * 1000) return n;
  return DAY_MS;
}

function r2Client(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: process.env.CLOUDFLARE_ENDPOINT!.trim(),
    credentials: {
      accessKeyId: process.env.CLOUDFLARE_ACCESS_KEY_ID!.trim(),
      secretAccessKey: process.env.CLOUDFLARE_SECRET_ACCESS_KEY!.trim(),
    },
  });
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export function getLogicalBackupSchedulerStatus() {
  return {
    started,
    enabled: backupsEnabled(),
    r2Configured: isR2Configured(),
    intervalMs: intervalMs(),
    lastSuccessAt,
    lastErrorAt,
    lastErrorMessage,
    running,
  };
}

export async function runLogicalBackupOnce(db: Pool = pool): Promise<{
  ok: boolean;
  key?: string;
  bytes?: number;
  counts?: Record<string, number>;
  error?: string;
}> {
  if (!isR2Configured()) {
    return { ok: false, error: `R2 not configured (${describeR2Config()})` };
  }
  if (running) {
    return { ok: false, error: "backup already running" };
  }

  running = true;
  try {
    const payload = await createLogicalBackupPayload(db);
    const body = gzipLogicalBackup(payload);
    const key = `backups/astrobot-backup-${stamp()}.json.gz`;
    const bucket = process.env.CLOUDFLARE_BUCKET_NAME!.trim();

    await r2Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: "application/gzip",
        Metadata: {
          format: payload.format,
          createdAt: payload.createdAt,
        },
      }),
    );

    lastSuccessAt = new Date().toISOString();
    lastErrorAt = null;
    lastErrorMessage = null;

    logger.info(
      { key, bytes: body.byteLength, counts: payload.counts },
      "Logical DB backup uploaded to R2",
    );

    if (process.env.NODE_ENV === "production") {
      const summary = Object.entries(payload.counts)
        .map(([table, n]) => `${table}=${n}`)
        .join(", ");
      void sendTelegramAlert(
        "Бэкап БД готов",
        `Файл: ${key}\nРазмер: ${body.byteLength} байт\n${summary}`,
        { endpoint: "logical-backup", extra: key },
      );
    }

    return { ok: true, key, bytes: body.byteLength, counts: payload.counts };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastErrorAt = new Date().toISOString();
    lastErrorMessage = message;
    logger.error({ err }, "Logical DB backup failed");
    if (process.env.NODE_ENV === "production") {
      void sendTelegramAlert(
        "Бэкап БД НЕ удался",
        message.slice(0, 800),
        { endpoint: "logical-backup", extra: "BACKUP_FAILED" },
      );
    }
    return { ok: false, error: message };
  } finally {
    running = false;
  }
}

/**
 * Starts a daily offsite logical backup to Cloudflare R2.
 * Safe to call once; no-ops if disabled or R2 missing.
 */
export function startLogicalBackupScheduler(): void {
  if (started) return;
  started = true;

  if (!backupsEnabled()) {
    logger.info("Logical backup scheduler disabled");
    return;
  }
  if (!isR2Configured()) {
    logger.warn(
      { r2: describeR2Config() },
      "Logical backup scheduler skipped: R2 not configured",
    );
    return;
  }

  const every = intervalMs();
  logger.info({ everyMs: every }, "Logical backup scheduler started");

  // First run shortly after boot so a fresh deploy creates a backup today.
  setTimeout(() => {
    void runLogicalBackupOnce();
  }, STARTUP_DELAY_MS);

  timer = setInterval(() => {
    void runLogicalBackupOnce();
  }, every);
  if (typeof timer === "object" && "unref" in timer) {
    timer.unref?.();
  }
}
