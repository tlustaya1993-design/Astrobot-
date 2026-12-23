import { getSessionId } from '@/lib/session';

const draftKey = () => `astrobot_payment_draft:${getSessionId()}`;

const MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type PaymentDraft = {
  text: string;
  conversationId: number | null;
  contactId: number | null;
  contactExtendedMode: boolean;
  savedAt: number;
};

function isPaymentDraft(value: unknown): value is PaymentDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as PaymentDraft;
  return typeof draft.text === 'string'
    && draft.text.trim().length > 0
    && (draft.conversationId == null || (typeof draft.conversationId === 'number' && Number.isFinite(draft.conversationId)))
    && (draft.contactId == null || (typeof draft.contactId === 'number' && Number.isFinite(draft.contactId)))
    && typeof draft.contactExtendedMode === 'boolean'
    && typeof draft.savedAt === 'number';
}

export function writePaymentDraft(input: {
  text: string;
  conversationId?: number | null;
  contactId?: number | null;
  contactExtendedMode?: boolean;
}): void {
  const text = input.text.trim();
  if (!text) return;
  const draft: PaymentDraft = {
    text,
    conversationId: input.conversationId ?? null,
    contactId: input.contactId ?? null,
    contactExtendedMode: Boolean(input.contactExtendedMode),
    savedAt: Date.now(),
  };
  try {
    sessionStorage.setItem(draftKey(), JSON.stringify(draft));
  } catch {
    /* ignore */
  }
}

export function readPaymentDraft(): PaymentDraft | null {
  try {
    const raw = sessionStorage.getItem(draftKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isPaymentDraft(parsed)) {
      clearPaymentDraft();
      return null;
    }
    if (Date.now() - parsed.savedAt > MAX_AGE_MS) {
      clearPaymentDraft();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPaymentDraft(): void {
  try {
    sessionStorage.removeItem(draftKey());
  } catch {
    /* ignore */
  }
}

export function paymentReturnPath(conversationId?: number | null): string {
  if (typeof conversationId === 'number' && Number.isFinite(conversationId) && conversationId > 0) {
    return `/chat/${conversationId}`;
  }
  if (typeof window !== 'undefined') {
    const path = window.location.pathname;
    if (/^\/chat(?:\/\d+)?$/.test(path)) return path;
  }
  return '/chat';
}
