const DEFAULT_FREE_REQUESTS_LIMIT = 5;
const DEFAULT_UNLIMITED_EMAILS: string[] = [];

/** Coerce DB/nullish billing counters — avoids NaN in canAfford when value is null. */
export function coerceNonNegInt(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function parseFreeQuota(): number {
  const raw = Number.parseInt(process.env.FREE_REQUESTS_QUOTA ?? "", 10);
  // Пустое/NaN/0: дефолт 5. Ноль в панелях часто означает «не задано», а не «запретить бесплатные».
  if (!Number.isFinite(raw) || raw < 1) {
    return DEFAULT_FREE_REQUESTS_LIMIT;
  }
  return raw;
}

export const FREE_REQUESTS_LIMIT = parseFreeQuota();

export function normalizeEmail(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function buildUnlimitedEmailSet(): Set<string> {
  const configured = (process.env.UNLIMITED_REQUEST_EMAILS ?? "")
    .split(",")
    .map(normalizeEmail)
    .filter(Boolean);

  return new Set([...DEFAULT_UNLIMITED_EMAILS, ...configured]);
}

const unlimitedEmailSet = buildUnlimitedEmailSet();

export function isUnlimitedEmail(email: string | null | undefined): boolean {
  const normalized = normalizeEmail(email);
  return normalized.length > 0 && unlimitedEmailSet.has(normalized);
}

export const isUnlimitedUser = isUnlimitedEmail;

export function getRemainingFreeRequests(requestsUsed: number, limit?: number | null): number {
  const used = coerceNonNegInt(requestsUsed);
  return Math.max(0, (limit ?? FREE_REQUESTS_LIMIT) - used);
}

/** NULL = configured legacy/Tetia quota; never infer the cohort from mutable profile fields. */
export function getQuotaSummary(user: {
  freeRequestsLimit: number | null;
  requestsUsed: number;
  requestsBalance: number;
  email: string | null;
}) {
  const freeLimit = user.freeRequestsLimit ?? FREE_REQUESTS_LIMIT;
  const freeRemaining = getRemainingFreeRequests(user.requestsUsed, freeLimit);
  const isUnlimited = isUnlimitedEmail(user.email);
  const remaining = isUnlimited
    ? Number.MAX_SAFE_INTEGER
    : freeRemaining + coerceNonNegInt(user.requestsBalance);
  return { freeLimit, freeRemaining, isUnlimited, remaining };
}

export function canAffordRequest(
  requestsUsed: number,
  requestsBalance: number,
  requestCost: number,
  email: string | null | undefined,
  limit?: number | null,
): boolean {
  const balance = coerceNonNegInt(requestsBalance);
  return balance >= getPaidUnitsForCharge(requestsUsed, requestCost, email, limit);
}

export function getPaidUnitsForCharge(
  requestsUsed: number,
  requestCost: number,
  email: string | null | undefined,
  limit?: number | null,
): number {
  if (requestCost <= 0) return 0;
  if (isUnlimitedEmail(email)) return 0;
  const freeRemaining = getRemainingFreeRequests(requestsUsed, limit);
  return Math.max(0, requestCost - freeRemaining);
}

/** Alias kept for callers/tests from main. */
export const getPaidUnitsNeeded = getPaidUnitsForCharge;

export function getBalanceAfterCharge(
  requestsUsed: number,
  requestsBalance: number,
  requestCost: number,
  email: string | null | undefined,
  limit?: number | null,
): number {
  if (requestCost <= 0) return coerceNonNegInt(requestsBalance);
  if (isUnlimitedEmail(email)) return coerceNonNegInt(requestsBalance);

  const balance = coerceNonNegInt(requestsBalance);
  const paidUnitsNeeded = getPaidUnitsForCharge(requestsUsed, requestCost, email, limit);
  return Math.max(0, balance - paidUnitsNeeded);
}
