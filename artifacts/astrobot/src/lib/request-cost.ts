export const LONG_QUESTION_CHARS = 1200;

export function getRequestCost(
  text: string,
  contactId: number | null | undefined,
  extended: boolean,
): number {
  const baseCost = text.trim().length >= LONG_QUESTION_CHARS ? 2 : 1;
  if (contactId && extended) {
    return baseCost >= 2 ? 3 : 2;
  }
  return baseCost;
}

export function getAvailableRequests(profile: {
  isUnlimited?: boolean | null;
  remaining?: number | null;
  freeRemaining?: number | null;
  requestsBalance?: number | null;
} | null | undefined): number | null {
  if (!profile) return null;
  if (profile.isUnlimited) return Number.POSITIVE_INFINITY;
  if (typeof profile.remaining === 'number' && Number.isFinite(profile.remaining)) {
    return Math.max(0, profile.remaining);
  }
  if (typeof profile.freeRemaining === 'number' || typeof profile.requestsBalance === 'number') {
    return Math.max(0, profile.freeRemaining ?? 0) + Math.max(0, profile.requestsBalance ?? 0);
  }
  return null;
}

export function formatRequestCount(count: number): string {
  if (!Number.isFinite(count)) return 'без лимита';
  const n = Math.max(0, Math.floor(count));
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${n} запросов`;
  if (mod10 === 1) return `${n} запрос`;
  if (mod10 >= 2 && mod10 <= 4) return `${n} запроса`;
  return `${n} запросов`;
}
