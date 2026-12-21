export const BALANCE_ALERT_USD = [10, 5] as const;
/** Sent once, so the chat shows the watcher is on. Never cleared by a top-up. */
export const BALANCE_INTRO_KEY = 0;

export type CreditSnapshot = {
  totalCredits: number;
  totalUsage: number;
  limitRemaining: number | null;
};

export function remainingUsd(snapshot: CreditSnapshot): number {
  const account = snapshot.totalCredits - snapshot.totalUsage;
  if (snapshot.limitRemaining == null || !Number.isFinite(snapshot.limitRemaining)) {
    return account;
  }
  return Math.min(account, snapshot.limitRemaining);
}

export function dueAlerts(remaining: number, already: ReadonlySet<number>): number[] {
  return BALANCE_ALERT_USD.filter((threshold) => remaining <= threshold && !already.has(threshold));
}

export function clearedAlerts(remaining: number, already: ReadonlySet<number>): number[] {
  return [...already].filter((threshold) => threshold > 0 && remaining > threshold);
}

export function balanceAlertsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = env.OPENROUTER_BALANCE_ALERTS?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return false;
  if (!env.OPENROUTER_API_KEY?.trim()) return false;
  if (!balanceAlertCanDeliver(env)) return false;
  if (flag === "1" || flag === "true" || flag === "on") return true;
  return env.RAILWAY_SERVICE_NAME?.trim().toLowerCase() === "astrobot";
}

/** Support bot already reaches the owner. The admin bot is blocked there. */
export function balanceAlertCanDeliver(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SUPPORT_N8N_NOTIFY_URL?.trim()) return true;
  if (!env.TELEGRAM_ADMIN_BOT_TOKEN?.trim()) return false;
  return Boolean(env.SUPPORT_OWNER_CHAT_ID?.trim() || env.TELEGRAM_ADMIN_CHAT_ID?.trim());
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

export function formatIntroMessage(remaining: number): string {
  return `Слежу за OpenRouter. Сейчас на счёте ${formatUsd(remaining)}. Напишу, когда останется $10, и отдельно когда останется $5.`;
}

export function formatThresholdMessage(threshold: number, remaining: number): string {
  const left = formatUsd(remaining);
  if (threshold <= 5) {
    return `OpenRouter: осталось ${left}. Это порог $5 — пополни, иначе ответы скоро встанут.`;
  }
  return `OpenRouter: осталось ${left}. Это порог $10.`;
}

export async function fetchOpenRouterCredits(apiKey: string): Promise<CreditSnapshot> {
  const headers = { Authorization: `Bearer ${apiKey}` };
  const creditsRes = await fetch("https://openrouter.ai/api/v1/credits", { headers });
  if (!creditsRes.ok) {
    throw new Error(`OpenRouter credits HTTP ${creditsRes.status}`);
  }
  const credits = (await creditsRes.json()) as {
    data?: { total_credits?: unknown; total_usage?: unknown };
  };
  const totalCredits = Number(credits.data?.total_credits);
  const totalUsage = Number(credits.data?.total_usage);
  if (!Number.isFinite(totalCredits) || !Number.isFinite(totalUsage)) {
    throw new Error("OpenRouter credits payload missing totals");
  }

  let limitRemaining: number | null = null;
  try {
    const keyRes = await fetch("https://openrouter.ai/api/v1/key", { headers });
    if (keyRes.ok) {
      const keyInfo = (await keyRes.json()) as { data?: { limit_remaining?: unknown } };
      const parsed = Number(keyInfo.data?.limit_remaining);
      if (Number.isFinite(parsed)) limitRemaining = parsed;
    }
  } catch {
    limitRemaining = null;
  }

  return { totalCredits, totalUsage, limitRemaining };
}
