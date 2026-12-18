const KEYS = {
  firstSuccessAt:      'pwa_first_success_at',
  sessionCount:        'pwa_session_count',
  actionsCount:        'pwa_actions_count',
  tutorialShownCount:  'pwa_tutorial_shown_count',
  tutorialLastShownAt: 'pwa_tutorial_last_shown_at',
  tutorialDismissedAt: 'pwa_tutorial_dismissed_at',
  // sessionStorage key — prevents counting refreshes as new sessions
  sessionStarted:      'pwa_session_started',
} as const;

/** Fired once after the first successful AI response (stream completed). */
export const PWA_FIRST_AI_SUCCESS_EVENT = 'astrobot:pwa-first-ai-success';

/** Opens the install guide on demand (profile, or after navigation back to chat). */
export const PWA_HELP_OPEN_EVENT = 'astrobot:pwa-help-open';
const PWA_HELP_PENDING_KEY = 'pwa_help_pending';

export function requestPwaHelp(): void {
  try {
    sessionStorage.setItem(PWA_HELP_PENDING_KEY, '1');
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new CustomEvent(PWA_HELP_OPEN_EVENT));
  } catch {
    /* ignore */
  }
}

export function consumePwaHelpRequest(): boolean {
  try {
    if (sessionStorage.getItem(PWA_HELP_PENDING_KEY) !== '1') return false;
    sessionStorage.removeItem(PWA_HELP_PENDING_KEY);
    return true;
  } catch {
    return false;
  }
}

let pwaHelpOpen = false;
const pwaHelpListeners = new Set<(open: boolean) => void>();

export function setPwaHelpOpen(open: boolean): void {
  if (pwaHelpOpen === open) return;
  pwaHelpOpen = open;
  pwaHelpListeners.forEach((listener) => listener(open));
}

export function isPwaHelpOpen(): boolean {
  return pwaHelpOpen;
}

export function subscribePwaHelpOpen(listener: (open: boolean) => void): () => void {
  pwaHelpListeners.add(listener);
  listener(pwaHelpOpen);
  return () => {
    pwaHelpListeners.delete(listener);
  };
}

function getInt(key: string): number {
  try { return parseInt(localStorage.getItem(key) ?? '0', 10) || 0; } catch { return 0; }
}

function setStr(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Session tracking — call once per app mount; sessionStorage guards refreshes

export function recordSessionStart(): void {
  try {
    if (sessionStorage.getItem(KEYS.sessionStarted) === '1') return;
    sessionStorage.setItem(KEYS.sessionStarted, '1');
  } catch { return; }
  setStr(KEYS.sessionCount, String(getInt(KEYS.sessionCount) + 1));
}

// ---------------------------------------------------------------------------
// AI success — call after every successful AI response

export function recordAiSuccess(): void {
  const isFirst = !localStorage.getItem(KEYS.firstSuccessAt);
  if (isFirst) {
    setStr(KEYS.firstSuccessAt, new Date().toISOString());
  }
  setStr(KEYS.actionsCount, String(getInt(KEYS.actionsCount) + 1));
  if (isFirst) {
    try {
      window.dispatchEvent(new CustomEvent(PWA_FIRST_AI_SUCCESS_EVENT));
    } catch { /* ignore */ }
  }
}

const SKIP_INTRO_PREFIX = 'astrobot_skip_intro:';
const TETIA_AI_PREFIX = 'astrobot_tetia_ai_ok:';

/** Воронка Тёти: не открывать баннер установки, пока не будет второго живого ответа. */
export function markSkipIntroPopups(sessionId: string): void {
  if (!sessionId) return;
  setStr(SKIP_INTRO_PREFIX + sessionId, '1');
}

export function isSkipIntroSession(sessionId: string): boolean {
  try {
    return localStorage.getItem(SKIP_INTRO_PREFIX + sessionId) === '1';
  } catch {
    return false;
  }
}

export function recordChatAiSuccess(sessionId: string): void {
  if (sessionId && isSkipIntroSession(sessionId)) {
    const key = TETIA_AI_PREFIX + sessionId;
    const next = getInt(key) + 1;
    setStr(key, String(next));
    if (next < 2) return;
  }
  recordAiSuccess();
}

// ---------------------------------------------------------------------------
// PWA prompt lifecycle (show once per device)

export function recordTutorialShown(): void {
  setStr(KEYS.tutorialShownCount, String(getInt(KEYS.tutorialShownCount) + 1));
  setStr(KEYS.tutorialLastShownAt, new Date().toISOString());
}

export function recordTutorialDismissed(): void {
  setStr(KEYS.tutorialDismissedAt, new Date().toISOString());
}

// ---------------------------------------------------------------------------
// Getters

export type PwaHints = {
  firstSuccessAt:      string | null;
  sessionCount:        number;
  actionsCount:        number;
  tutorialShownCount:  number;
  tutorialLastShownAt: string | null;
  tutorialDismissedAt: string | null;
};

export function getPwaHints(): PwaHints {
  try {
    return {
      firstSuccessAt:      localStorage.getItem(KEYS.firstSuccessAt),
      sessionCount:        getInt(KEYS.sessionCount),
      actionsCount:        getInt(KEYS.actionsCount),
      tutorialShownCount:  getInt(KEYS.tutorialShownCount),
      tutorialLastShownAt: localStorage.getItem(KEYS.tutorialLastShownAt),
      tutorialDismissedAt: localStorage.getItem(KEYS.tutorialDismissedAt),
    };
  } catch {
    return {
      firstSuccessAt: null, sessionCount: 0, actionsCount: 0,
      tutorialShownCount: 0, tutorialLastShownAt: null, tutorialDismissedAt: null,
    };
  }
}

/**
 * Show the PWA install prompt exactly once: after the first successful AI reply.
 * Caller must also skip standalone/PWA and active onboarding overlays.
 */
export function shouldShowPwaPrompt(): boolean {
  const h = getPwaHints();
  if (!h.firstSuccessAt) return false;
  if (h.tutorialShownCount > 0) return false;
  if (h.tutorialDismissedAt) return false;
  return true;
}

/** @deprecated Use shouldShowPwaPrompt */
export function shouldShowPwaTutorial(): { show: boolean; reason: string | null } {
  const show = shouldShowPwaPrompt();
  return { show, reason: show ? null : 'conditions_not_met' };
}
