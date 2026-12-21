import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { logger } from "./logger.js";
import { sendTelegramPlain } from "./telegram-alert.js";
import {
  BALANCE_INTRO_KEY,
  balanceAlertsEnabled,
  clearedAlerts,
  dueAlerts,
  fetchOpenRouterCredits,
  formatIntroMessage,
  formatThresholdMessage,
  remainingUsd,
} from "./openrouter-balance.js";

const CHECK_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 20_000;
const LOCK_KEY = 814_201_512;

let started = false;
let running = false;

function intervalMs(): number {
  const n = Number.parseInt(process.env.OPENROUTER_BALANCE_CHECK_MS ?? "", 10);
  if (Number.isFinite(n) && n >= 60_000) return n;
  return CHECK_MS;
}

async function loadNotified(client: PoolClient): Promise<Set<number>> {
  const res = await client.query<{ threshold_usd: number }>(
    "SELECT threshold_usd FROM openrouter_balance_alerts",
  );
  return new Set(res.rows.map((row) => Number(row.threshold_usd)));
}

async function claim(client: PoolClient, threshold: number, remaining: number): Promise<boolean> {
  const res = await client.query(
    `INSERT INTO openrouter_balance_alerts (threshold_usd, remaining_usd)
     VALUES ($1, $2)
     ON CONFLICT (threshold_usd) DO NOTHING
     RETURNING threshold_usd`,
    [threshold, remaining],
  );
  return res.rowCount === 1;
}

async function release(client: PoolClient, threshold: number): Promise<void> {
  await client.query("DELETE FROM openrouter_balance_alerts WHERE threshold_usd = $1", [threshold]);
}

async function deliverBalanceAlert(text: string): Promise<boolean> {
  const notifyUrl = process.env.SUPPORT_N8N_NOTIFY_URL?.trim();
  if (notifyUrl) {
    const secret = process.env.SUPPORT_BRIDGE_SECRET?.trim();
    const chatId = process.env.SUPPORT_OWNER_CHAT_ID?.trim();
    const res = await fetch(notifyUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "x-support-bridge-secret": secret } : {}),
      },
      body: JSON.stringify({
        text,
        ...(chatId ? { chat_id: chatId } : {}),
      }),
    });
    if (!res.ok) {
      throw new Error(`Owner notify HTTP ${res.status}`);
    }
    return true;
  }
  return sendTelegramPlain(text);
}

async function notify(client: PoolClient, threshold: number, remaining: number, text: string): Promise<void> {
  const won = await claim(client, threshold, remaining);
  if (!won) return;
  try {
    const sent = await deliverBalanceAlert(text);
    if (!sent) await release(client, threshold);
  } catch (err) {
    await release(client, threshold);
    logger.warn({ err, threshold }, "OpenRouter balance Telegram send failed");
  }
}

async function checkOnce(client: PoolClient): Promise<void> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return;

  const snapshot = await fetchOpenRouterCredits(apiKey);
  const remaining = remainingUsd(snapshot);
  const already = await loadNotified(client);

  const cleared = clearedAlerts(remaining, already);
  if (cleared.length > 0) {
    await client.query("DELETE FROM openrouter_balance_alerts WHERE threshold_usd = ANY($1::int[])", [
      cleared,
    ]);
    for (const threshold of cleared) already.delete(threshold);
  }

  if (!already.has(BALANCE_INTRO_KEY)) {
    await notify(client, BALANCE_INTRO_KEY, remaining, formatIntroMessage(remaining));
  }

  for (const threshold of dueAlerts(remaining, already)) {
    await notify(client, threshold, remaining, formatThresholdMessage(threshold, remaining));
  }

  logger.info({ remaining: Number(remaining.toFixed(2)) }, "OpenRouter balance checked");
}

async function runSafely(): Promise<void> {
  if (running || !pool) return;
  running = true;
  const client = await pool.connect();
  let locked = false;
  try {
    const lock = await client.query<{ ok: boolean | string }>("SELECT pg_try_advisory_lock($1) AS ok", [
      LOCK_KEY,
    ]);
    const ok = lock.rows[0]?.ok;
    locked = ok === true || ok === "t" || ok === "true";
    if (!locked) return;
    await checkOnce(client);
  } catch (err) {
    logger.warn({ err }, "OpenRouter balance check failed");
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
      } catch (err) {
        logger.warn({ err }, "OpenRouter balance lock release failed");
      }
    }
    client.release();
    running = false;
  }
}

export function startOpenRouterBalanceAlerts(): void {
  if (started) return;
  if (!balanceAlertsEnabled()) {
    logger.info("OpenRouter balance alerts disabled");
    return;
  }
  if (!pool) {
    logger.warn("OpenRouter balance alerts skipped: no database");
    return;
  }
  started = true;
  const every = intervalMs();
  logger.info({ everyMs: every }, "OpenRouter balance alerts started");
  setTimeout(() => void runSafely(), STARTUP_DELAY_MS);
  setInterval(() => void runSafely(), every);
}
