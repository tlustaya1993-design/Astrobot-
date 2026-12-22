export const ONBOARDING_INTENT_KEY = 'astrobot_onboarding_intent';

export type OnboardingIntent = 'relationships' | 'work' | 'own';

export const ONBOARDING_INTENT_OPTIONS: Array<{
  id: OnboardingIntent;
  label: string;
  prompt: string;
}> = [
  { id: 'relationships', label: 'Отношения', prompt: 'Что у меня с отношениями?' },
  { id: 'work', label: 'Работа', prompt: 'Что у меня с работой?' },
  { id: 'own', label: 'Свой вопрос', prompt: '' },
];

export function isOnboardingIntent(value: unknown): value is OnboardingIntent {
  return value === 'relationships' || value === 'work' || value === 'own';
}

export function readOnboardingIntent(): OnboardingIntent | null {
  try {
    const raw = sessionStorage.getItem(ONBOARDING_INTENT_KEY);
    return isOnboardingIntent(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeOnboardingIntent(intent: OnboardingIntent): void {
  try {
    sessionStorage.setItem(ONBOARDING_INTENT_KEY, intent);
  } catch {
    /* ignore */
  }
}

export function peekOnboardingIntentPrompt(): string {
  const intent = readOnboardingIntent();
  if (!intent) return '';
  return ONBOARDING_INTENT_OPTIONS.find((item) => item.id === intent)?.prompt ?? '';
}

export function consumeOnboardingIntentPrompt(): string {
  const prompt = peekOnboardingIntentPrompt();
  try {
    sessionStorage.removeItem(ONBOARDING_INTENT_KEY);
  } catch {
    /* ignore */
  }
  return prompt;
}
