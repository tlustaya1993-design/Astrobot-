import { getSessionId } from '@/lib/session';

export const SAVED_SITUATION_KEY = 'astrobot_saved_situation';
export const SAVED_SITUATION_OPEN_KEY = 'astrobot_saved_situation_open';
export const SAVED_SITUATION_DISMISS_KEY = 'astrobot_saved_situation_dismiss';
const scope = (key: string) => `${key}:${getSessionId()}`;

export type SavedSituationDelayDays = 3 | 7;

export type SavedSituation = {
  question: string;
  conversationId: number;
  contactId: number | null;
  contactExtendedMode: boolean;
  savedAt: number;
  checkAt: number;
  delayDays: SavedSituationDelayDays;
};

function isSavedSituation(value: unknown): value is SavedSituation {
  if (!value || typeof value !== 'object') return false;
  const item = value as SavedSituation;
  return typeof item.question === 'string'
    && item.question.trim().length > 0
    && typeof item.conversationId === 'number'
    && Number.isFinite(item.conversationId)
    && item.conversationId > 0
    && (item.contactId == null || (typeof item.contactId === 'number' && Number.isFinite(item.contactId)))
    && typeof item.contactExtendedMode === 'boolean'
    && typeof item.savedAt === 'number'
    && typeof item.checkAt === 'number'
    && (item.delayDays === 3 || item.delayDays === 7);
}

export function readSavedSituation(): SavedSituation | null {
  try {
    const raw = localStorage.getItem(scope(SAVED_SITUATION_KEY));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isSavedSituation(parsed)) {
      localStorage.removeItem(scope(SAVED_SITUATION_KEY));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeSavedSituation(input: {
  question: string;
  conversationId: number;
  contactId?: number | null;
  contactExtendedMode?: boolean;
  delayDays: SavedSituationDelayDays;
}): SavedSituation | null {
  const question = input.question.trim();
  if (!question || !Number.isFinite(input.conversationId) || input.conversationId <= 0) return null;
  const savedAt = Date.now();
  const item: SavedSituation = {
    question,
    conversationId: input.conversationId,
    contactId: input.contactId ?? null,
    contactExtendedMode: Boolean(input.contactExtendedMode),
    savedAt,
    checkAt: savedAt + input.delayDays * 24 * 60 * 60 * 1000,
    delayDays: input.delayDays,
  };
  try {
    localStorage.setItem(scope(SAVED_SITUATION_KEY), JSON.stringify(item));
  } catch {
    return null;
  }
  return item;
}

export function clearSavedSituation(): boolean {
  try {
    localStorage.removeItem(scope(SAVED_SITUATION_KEY));
    return true;
  } catch {
    return false;
  }
}

export function isSavedSituationDue(item: SavedSituation, now = Date.now()): boolean {
  return item.checkAt <= now;
}

export function formatSavedSituationDate(checkAt: number): string {
  const date = new Date(checkAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

export function savedSituationFollowUpPrompt(question: string): string {
  const cleaned = question.trim().replace(/[?!.…]+$/u, '');
  return `Вернёмся к вопросу: ${cleaned}. Что изменилось?`;
}

export function markSavedSituationOpen(conversationId: number): void {
  try {
    sessionStorage.setItem(scope(SAVED_SITUATION_OPEN_KEY), String(conversationId));
  } catch {
    /* ignore */
  }
}

export function consumeSavedSituationOpen(conversationId: number | undefined): boolean {
  if (!conversationId) return false;
  try {
    const raw = sessionStorage.getItem(scope(SAVED_SITUATION_OPEN_KEY));
    if (raw !== String(conversationId)) return false;
    sessionStorage.removeItem(scope(SAVED_SITUATION_OPEN_KEY));
    return true;
  } catch {
    return false;
  }
}

export function dismissSavedSituationOffer(key: string): void {
  try {
    sessionStorage.setItem(scope(SAVED_SITUATION_DISMISS_KEY), key);
  } catch {
    /* ignore */
  }
}

export function isSavedSituationOfferDismissed(key: string): boolean {
  try {
    return sessionStorage.getItem(scope(SAVED_SITUATION_DISMISS_KEY)) === key;
  } catch {
    return false;
  }
}
