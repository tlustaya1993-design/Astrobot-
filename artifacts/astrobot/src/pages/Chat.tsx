import { awaitingDelivery, settleRestoredRequest, type Delivery } from "@/lib/chat-request";
import { SolarCityCard, type CityPrompt, type SolarPlace } from "@/components/SolarCityCard";
import { SolarReadingHeader, type SolarHeader } from "@/components/chat/SolarReadingHeader";
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useRoute, useLocation } from 'wouter';
import { Send, Sparkles, ChevronLeft, Copy, RotateCcw, MessageSquare, User, BookOpen } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { useQueryClient } from '@tanstack/react-query';
import { useTutorial, isTutorialDone, FRESH_ONBOARDING_KEY } from '@/context/TutorialContext';
import { AppLayout } from '@/components/layout/AppLayout';
import {
  useGetMe,
  useGetOpenaiConversation,
  useListOpenaiConversations,
  getGetOpenaiConversationQueryKey,
  getListOpenaiConversationsQueryKey,
  getGetMeQueryKey,
} from '@workspace/api-client-react';
import { getAuthHeaders, getSessionId } from '@/lib/session';
import { isSkipIntroSession, markSkipIntroPopups } from '@/lib/pwa-hints';
import { readTetiaEntry } from '@/lib/tetia-entry';
import { useChatStream } from '@/hooks/use-chat-stream';
import AstroMarkdown from '@/components/chat/AstroMarkdown';
import PeoplePanel from '@/components/chat/PeoplePanel';
import YearReadingBanner from '@/components/chat/YearReadingBanner';
import YearReadingDecor from '@/components/chat/YearReadingDecor';
import '@/components/chat/year-reading-2027.css';
import ContactAnalysisModeScreen from '@/components/chat/ContactAnalysisModeScreen';
import ContactHeaderModeSwitch from '@/components/chat/ContactHeaderModeSwitch';
import ChatQuickPromptSlider from '@/components/chat/ChatQuickPromptSlider';
import FollowUpChips from '@/components/chat/FollowUpChips';
import { buildFollowUpChips } from '@/lib/follow-up-chips';
import {
  buildFollowUpAssistantKey,
  fetchFollowUpChipsFromApi,
} from '@/lib/fetch-follow-up-chips';
import { ChatOnboardingOverlay, type ChatOnboardingPhase } from '@/components/chat/ChatOnboardingOverlay';
import HistoryDrawer from '@/components/chat/HistoryDrawer';
import AuthModal from '@/components/AuthModal';
import DailyForecastCard from '@/components/chat/DailyForecastCard';
import { LiveFeed } from '@/components/feed/PersonalFeed';
import { weekReviewKey } from '@/lib/personal-feed';
import PaywallSheet from '@/components/billing/PaywallSheet';
import ProfileSheet from '@/components/profile/ProfileSheet';
import PwaInstallBanner from '@/components/pwa/PwaInstallBanner';
import { useAuth } from '@/context/AuthContext';
import { toast } from '@/hooks/use-toast';
import { ConsentCheckboxText, hasStoredConsent, recordConsent } from '@/components/legal/ConsentCheckbox';
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { getToken } from '@/lib/session';
import {
  getContactExtendedMode as loadContactExtendedMode,
  setContactExtendedMode as saveContactExtendedMode,
} from '@/lib/contactAnalysisMode';
import { consumeOnboardingIntentPrompt, peekOnboardingIntentPrompt } from '@/lib/onboarding-intent';
import {
  formatRequestCount,
  getAvailableRequests,
  getRequestCost,
  LONG_QUESTION_CHARS,
} from '@/lib/request-cost';
import {
  clearPaymentDraft,
  readPaymentDraft,
  writePaymentDraft,
} from '@/lib/payment-draft';
import {
  clearSavedSituation,
  consumeSavedSituationOpen,
  dismissSavedSituationOffer,
  formatSavedSituationDate,
  isSavedSituationDue,
  isSavedSituationOfferDismissed,
  markSavedSituationOpen,
  readSavedSituation,
  savedSituationFollowUpPrompt,
  writeSavedSituation,
  type SavedSituation,
  type SavedSituationDelayDays,
} from '@/lib/saved-situation';

const POST_PAYMENT_REGISTER_NUDGE_KEY = 'astrobot_post_payment_register_nudge';
const CHAT_ONBOARDING_STORAGE_KEY = 'astrobot_chat_onboarding_v1';

const HAPTIC_COOLDOWN_MS = 140;
const MAX_CHAT_MESSAGE_CHARS = 8000;
const CHAR_COUNTER_THRESHOLD = 3000;

/**
 * Тактильный отклик при отправке: работает только там, где браузер реализует Vibration API
 * (чаще всего Chrome на Android). На iPhone любые браузеры (включая Яндекс) идут через WebKit —
 * для обычного сайта вибромотор недоступен, это ограничение iOS, а не приложения.
 */
function trySendHaptic(lastAtRef: React.MutableRefObject<number>) {
  try {
    const now = Date.now();
    if (now - lastAtRef.current < HAPTIC_COOLDOWN_MS) return;
    lastAtRef.current = now;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      // Два коротких импульса заметнее, чем один на 12 мс.
      navigator.vibrate([22, 45, 28]);
    }
  } catch {
    /* ignore */
  }
}

type QuickPrompt = {
  label: string;
  prompt: string;
};

type Gender = 'male' | 'female' | 'unknown';

function resolveGender(raw?: string | null): Gender {
  const v = String(raw || '').trim().toLowerCase();
  if (!v) return 'unknown';
  if (/(female|woman|girl|жен|дев|f)/.test(v)) return 'female';
  if (/(male|man|boy|муж|пар|m)/.test(v)) return 'male';
  return 'unknown';
}

function pronounsByGender(gender: Gender): {
  subject: 'он' | 'она';
  object: 'его' | 'её';
  possessiveCap: 'Его' | 'Её';
} {
  if (gender === 'female') {
    return { subject: 'она', object: 'её', possessiveCap: 'Её' };
  }
  return { subject: 'он', object: 'его', possessiveCap: 'Его' };
}

const SELF_EMPTY_HEADING = 'Привет, я твой АстроБот!';
const CHAT_STARTERS = [
  'О чём спросим звёзды?',
  'Астро помощь готова к работе',
  'Посмотрим небо?',
  'Что хочется прояснить у транзитов?',
  'Слушаю тебя. спрашиваю небо',
  'Что обсудим?',
  'Какой вопрос на душе?',
  'Давай разберёмся.',
];

// Keep the same rotation in memory if the browser blocks local storage.
const welcomeMemory = new Map<string, string>();

function nextChatStarter(owner: string, explicit: boolean) {
  const key = `astrobot:welcome:${owner}`;
  const today = new Date().toDateString();
  let previous = welcomeMemory.get(key);
  try { previous = localStorage.getItem(key) ?? previous; } catch { /* private browsing */ }
  const [day, last] = previous?.split('|') ?? [];
  const greet = !explicit && day !== today;
  const index = greet ? -1 : ((Number(last ?? -1) + 1) % CHAT_STARTERS.length);
  const value = `${today}|${index}`;
  welcomeMemory.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* use memory */ }
  return greet ? null : CHAT_STARTERS[index];
}
const SELF_EMPTY_WELCOME = 'Что тебя волнует сегодня? Давай разберёмся вместе.';

type MeQuota = {
  isUnlimited?: boolean | null;
  remaining?: number | null;
  freeRemaining?: number | null;
  requestsBalance?: number | null;
};

function formatChatDay(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function formatChatTime(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}


function leavesSolarPlace(text: string) {
  return /соляр|натал|транзит|синастри|прогноз|текущ|нынешн|следующ|(?<![а-яё])др(?![а-яё])|день\s+рождения/i.test(text)
    || /(?<!\d)(?:\d{2}|\d{4})\s*[-–—/]\s*(?:\d{2}|\d{4})(?!\d)/.test(text)
    || /(?:имею в виду|я про|речь про).{0,20}20\d{2}/i.test(text);
}

function selfPrompts(): QuickPrompt[] {
  return [
    { label: 'Хочу узнать себя лучше', prompt: 'Хочу узнать себя лучше' },
    { label: 'Что сейчас за период в моей жизни?', prompt: 'Что сейчас за период в моей жизни?' },
    { label: 'Мне тяжело. Что может помочь?', prompt: 'Мне тяжело. Что может помочь?' },
    { label: 'Что у меня с отношениями?', prompt: 'Что у меня с отношениями?' },
    { label: 'Что у меня с работой?', prompt: 'Что у меня с работой?' },
    { label: 'Что у меня с деньгами?', prompt: 'Что у меня с деньгами?' },
  ];
}

function partnerPrompts(gender: Gender): QuickPrompt[] {
  const p = pronounsByGender(gender);
  return [
    { label: 'Совместимость', prompt: 'Расскажи о нашей совместимости' },
    { label: `Как ${p.subject} сейчас`, prompt: 'Что сейчас происходит в его/ее жизни?' },
    { label: 'Наше будущее', prompt: 'Дай прогноз по нам на ближайшее будущее.' },
    { label: 'Наши проблемы', prompt: 'Что мешает нам в отношениях?' },
    { label: '5 лет вперёд', prompt: 'Дай прогноз по нам на ближайшие 5 лет.' },
  ];
}

function bossPrompts(gender: Gender): QuickPrompt[] {
  const p = pronounsByGender(gender);
  return [
    { label: 'Как общаться', prompt: 'Как лучше выстроить коммуникацию с начальником?' },
    { label: 'Моё повышение', prompt: 'Могу ли я рассчитывать на повышение?' },
    { label: 'Риск увольнения', prompt: 'Есть ли риск увольнения в ближайшее время?' },
    { label: `Что ${p.subject} думает`, prompt: 'Что он/она думает обо мне в рабочем контексте?' },
    { label: 'Рост дохода', prompt: 'Что поможет мне вырастить доход в работе?' },
  ];
}

function childPrompts(gender: Gender): QuickPrompt[] {
  const p = pronounsByGender(gender);
  return [
    { label: `Лучше узнать ${p.object}`, prompt: 'Помоги мне лучше понять моего ребенка' },
    { label: `${p.possessiveCap} таланты`, prompt: 'В чём природный талант моего ребёнка?' },
    { label: `${p.possessiveCap} учёба`, prompt: 'Как ребёнку даётся учёба и новые навыки?' },
    { label: 'Наше общение', prompt: 'Что я могу улучшить в нашем общении?' },
    { label: `Как ${p.subject} сейчас`, prompt: 'Что сейчас происходит у ребёнка?' },
  ];
}

function detectContactKind(relationRaw: string): 'husband' | 'child' | 'boss' | 'other' {
  const relation = relationRaw.toLowerCase();
  if (/(муж|супруг|партнер|партнёр|парень|любим|жена|супруга|девушк|партнерш)/.test(relation)) return 'husband';
  if (/(ребен|ребён|сын|дочь|дочка|малыш)/.test(relation)) return 'child';
  if (/(началь|руковод|босс|директор|шеф)/.test(relation)) return 'boss';
  return 'other';
}

function detectGenderByRelation(relationRaw: string): Gender {
  const relation = relationRaw.toLowerCase();
  if (/(муж|супруг|партнер|партнёр|парень|любим|начальник|руководитель|босс|директор|шеф|сын|мальчик)/.test(relation)) return 'male';
  if (/(жена|супруга|девушка|любимая|начальница|руководительница|директриса|шефиня|дочь|дочка|девочк)/.test(relation)) return 'female';
  return 'unknown';
}

function isErrorMessage(content: string): boolean {
  const c = content.trimStart();
  return (
    c.startsWith('Сейчас не получилось ответить:') ||
    c.startsWith('Ответ оборвался и может быть неполным:') ||
    c.includes('похоже, соединение прервалось') ||
    c.includes('отправка прервалась') ||
    c.includes('сервис сейчас отвечает медленнее обычного') ||
    c.startsWith('Сервер временно недоступен') ||
    c.includes('Секунду собираю инфу по крупицам звездной пыли') ||
    c.includes('Звезды не всегда бывают покладистыми') ||
    c.includes('достучаться до небес') ||
    c.includes('споткнулся, пока шел')
  );
}

function topWithinScrollParent(el: HTMLElement, scrollParent: HTMLElement): number {
  const pr = scrollParent.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  return er.top - pr.top + scrollParent.scrollTop;
}

/** После отправки: целиком последнее сообщение пользователя + начало ответа ассистента; не вызывать на каждый чанк стрима. */
function alignScrollAfterUserSend(
  container: HTMLElement,
  userEl: HTMLElement,
  assistantEl: HTMLElement,
) {
  const margin = 10;
  const assistantPeek = 80;

  const uTop = topWithinScrollParent(userEl, container);
  const uBottom = uTop + userEl.offsetHeight;
  const aTop = topWithinScrollParent(assistantEl, container);
  const ch = container.clientHeight;
  const maxScroll = Math.max(0, container.scrollHeight - ch);

  let scrollTop = uBottom - ch + assistantPeek;
  scrollTop = Math.max(scrollTop, uBottom - ch + margin);
  scrollTop = Math.min(scrollTop, uTop - margin);
  scrollTop = Math.max(0, Math.min(maxScroll, scrollTop));

  const bottom = scrollTop + ch;
  if (aTop + 8 > bottom) {
    scrollTop = Math.min(maxScroll, aTop - ch + margin + assistantPeek);
    scrollTop = Math.max(0, scrollTop);
  }

  container.scrollTop = scrollTop;
}


const SOLAR_WAIT_MARKS = ["✦", "✧", "⋆", "✶", "★", "☆", "☺"];

function solarProgressLabel(seconds: number, checking: boolean) {
  if (checking) return "Проверяю точность ответа…";
  if (seconds < 5) return "Рассчитываю карту соляра…";
  if (seconds < 15) return "Анализирую планеты и аспекты…";
  if (seconds < 25) return "Определяю ключевые темы года…";
  return "Собираю персональный прогноз…";
}

export function AnswerProgress({ solar = false, checking = false }: { solar?: boolean; checking?: boolean }) {
  const reduceMotion = useReducedMotion() ?? false;
  const [seconds, setSeconds] = useState(0);
  const [mark, setMark] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    const sparkle = !reduceMotion
      ? setInterval(() => setMark((n) => (n + 1) % SOLAR_WAIT_MARKS.length), 420)
      : undefined;
    return () => {
      clearInterval(timer);
      if (sparkle) clearInterval(sparkle);
    };
  }, [solar, reduceMotion]);
  const label = solar
    ? solarProgressLabel(seconds, checking)
    : seconds < 15 ? "Готовлю ответ" : "Покажу ответ после проверки";
  return <span className="text-sm text-muted-foreground">
    <span role="status">{label}</span>
    <span aria-hidden="true"> {SOLAR_WAIT_MARKS[reduceMotion ? 0 : mark]}</span>
  </span>;
}

export default function Chat() {
  const reduceMotion = useReducedMotion() ?? false;
  const webVibrateAvailable = useMemo(
    () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function',
    [],
  );
  const [match, params] = useRoute('/chat/:id?');
  const [, setLocation] = useLocation();
  const { isLoggedIn, openAuthModal, logout } = useAuth();
  const { step: tutorialStep, isActive: tutorialActive } = useTutorial();
  const [freshOnboarding] = useState(() => {
    try { return sessionStorage.getItem(FRESH_ONBOARDING_KEY) === '1'; } catch { return false; }
  });
  const [starter, setStarter] = useState<string | null>(null);
  const [newChatCount, setNewChatCount] = useState(0);
  const startNewQuestion = () => setNewChatCount((count) => count + 1);
  const [feedOpen, setFeedOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const owner = getSessionId();
  const [savedSituation, setSavedSituation] = useState<SavedSituation | null>(() => readSavedSituation());
  const sending = useRef(false);
  useEffect(() => {
    setSavedSituation(readSavedSituation());
    setFeedOpen(false);
  }, [owner]);
  const [saveOfferDismissedKey, setSaveOfferDismissedKey] = useState<string | null>(null);
  const [showPostPaymentRegisterNudge, setShowPostPaymentRegisterNudge] = useState(false);
  const [postPaymentAppliedCredits, setPostPaymentAppliedCredits] = useState<number | null>(null);
  const [postPaymentStatus, setPostPaymentStatus] = useState<'checking' | 'credited' | 'unconfirmed' | null>(null);
  const conversationId = match && params?.id ? parseInt(params.id, 10) : undefined;
  const queryClient = useQueryClient();
  const { data: me, isLoading: isProfileLoading } = useGetMe({
    request: { headers: getAuthHeaders() },
  });
  const tetiaEntry = readTetiaEntry(me);
  const skipIntroPopups = isSkipIntroSession(getSessionId()) || tetiaEntry.skipIntro;

  const { data: conversations } = useListOpenaiConversations({
    request: { headers: getAuthHeaders() },
    query: { queryKey: getListOpenaiConversationsQueryKey(), enabled: Boolean(me?.onboardingDone) && !freshOnboarding },
  });
  const lastConversation = conversations?.find((item) =>
    item.id && (!('hasQuestions' in item) || item.hasQuestions === true)
  );
  const profileName = me?.name?.trim() || '';

  const { data: conversation, isLoading } = useGetOpenaiConversation(
    conversationId || 0,
    {
      request: { headers: getAuthHeaders() },
      query: {
        queryKey: getGetOpenaiConversationQueryKey(conversationId || 0),
        refetchOnMount: "always",
        refetchOnReconnect: "always",
        refetchOnWindowFocus: "always",
        refetchInterval: query => awaitingDelivery(query.state.data?.messages) ? 3000 : false,
        enabled: !!conversationId,
      }
    }
  );

  const {
    localMessages,
    isStreaming: streamingLocally,
    streamingConversationId,
    sendMessage,
    removeLocalMessages,
    paywallState,
    closePaywall,
    failureCount,
  } = useChatStream();
  useEffect(() => {
    settleRestoredRequest(conversation?.messages.at(-1) as Delivery | undefined);
  }, [conversation?.messages]);
  const serverPending = awaitingDelivery(conversation?.messages);
  const isStreaming = streamingLocally || serverPending;
  const [inputValue, setInputValue] = useState(() => {
    const draft = readPaymentDraft();
    if (draft?.text && (!draft.conversationId || !conversationId || draft.conversationId === conversationId)) return draft.text;
    return freshOnboarding ? peekOnboardingIntentPrompt() : '';
  });
  useEffect(() => {
    if (!freshOnboarding) return;
    consumeOnboardingIntentPrompt();
  }, [freshOnboarding]);
  const [needsConsent, setNeedsConsent] = useState(() => !hasStoredConsent());
  const [acceptLegal, setAcceptLegal] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<number | null>(null);
  /** Расширенный разбор по контакту: каждое сообщение = 2× запроса (см. сервер). */
  const [contactExtendedMode, setContactExtendedMode] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [contextSwitchTargetId, setContextSwitchTargetId] = useState<number | null | undefined>(undefined);
  const [contactsCount, setContactsCount] = useState<number | null>(null);
  const [onboardingPhase, setOnboardingPhase] = useState<ChatOnboardingPhase | null>(null);
  const [contactRelationById, setContactRelationById] = useState<Record<number, string>>({});
  const [contactNameById, setContactNameById] = useState<Record<number, string>>({});
  const [contactGenderById, setContactGenderById] = useState<Record<number, Gender>>({});
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const pendingScrollAfterSendRef = useRef(false);
  const initialOpenScrolledConversationRef = useRef<number | null>(null);
  /** Если пользователь вручную скроллит/касается во время ответа — автоследование отключаем. */
  const autoScrollEnabledRef = useRef(true);
  const onStreamingRevealProgress = useCallback(() => {
    const container = messagesScrollRef.current;
    if (container && autoScrollEnabledRef.current) container.scrollTop = container.scrollHeight;
  }, []);

  const lastSendHapticAtRef = useRef(0);

  type LlmFollowUpState = {
    key: string;
    messageId: number | null;
    chips: ReturnType<typeof buildFollowUpChips>;
    status: 'loading' | 'done' | 'error';
  };
  const [llmFollowUp, setLlmFollowUp] = useState<LlmFollowUpState | null>(null);
  const followUpFetchAbortRef = useRef<AbortController | null>(null);
  const followUpFetchedKeyRef = useRef<string | null>(null);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const wasStreamingOnThisChatRef = useRef(false);

  const resizeComposer = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const next = el.value ? Math.max(el.scrollHeight + 2, 52) : 52;
    el.style.height = `${next}px`;
  };

  // Swipe-from-left-edge detection
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = Math.abs(e.changedTouches[0].clientY - touchStartY.current);
    if (touchStartX.current < 40 && dx > 60 && dy < 80) {
      setShowHistory(true);
    }
  };

  // Чтобы “следование за ботом” не мешало читать: если пользователь трогает область сообщений — выключаем.
  const stopAutoScroll = () => {
    if (!isStreamVisibleHere) return;
    autoScrollEnabledRef.current = false;
  };

  const isLikelySameMessage = (
    persisted: { role: string; content: string; createdAt?: string | Date },
    local: { role: string; content: string; createdAt?: string | Date },
  ) => {
    if (persisted.role !== local.role) return false;
    if (persisted.content !== local.content) return false;

    const pTime = persisted.createdAt ? new Date(persisted.createdAt).getTime() : NaN;
    const lTime = local.createdAt ? new Date(local.createdAt).getTime() : NaN;
    if (!Number.isFinite(pTime) || !Number.isFinite(lTime)) return false;

    // Optimistic local copy and persisted DB copy should be close in time.
    return Math.abs(pTime - lTime) < 120_000;
  };

  // Memoised so the O(n×m) filter + array allocation doesn't run on every
  // ~30ms re-render during streaming. Re-runs only when persisted messages
  // or localMessages actually change.
  const isStreamVisibleHere =
    streamingLocally &&
    streamingConversationId != null &&
    conversationId === streamingConversationId;

  const localMessagesForView = useMemo(() => {
    if (conversationId != null) {
      return localMessages.filter((m) => m.conversationId === conversationId);
    }
    return localMessages.filter((m) => m.conversationId === 0);
  }, [localMessages, conversationId]);

  const displayMessages = useMemo(() => {
    const persisted = conversation?.messages ?? [];
    if (localMessagesForView.length === 0) return persisted;
    if (persisted.length === 0) return localMessagesForView;
    const pendingLocal = localMessagesForView.filter(
      (lm) => !persisted.some((pm) => isLikelySameMessage(pm, lm)
        || (lm.role === "user" && pm.role === "user" && pm.content === lm.content)),
    );
    return [...persisted, ...pendingLocal];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.messages, localMessagesForView]);
  const solarPlaque = useMemo(() => {
    let header: SolarHeader | undefined;
    for (let i = displayMessages.length - 1; i >= 0; i--) {
      const message = displayMessages[i] as { method?: string; solarHeader?: SolarHeader };
      if (message.solarHeader) header = message.solarHeader;
      if (message.method) return message.method === "solar" ? header : undefined;
    }
    return header;
  }, [displayMessages]);

  // Do not clear local stream state on navigation — fetch continues; filter by conversationId above.

  const lastSyncedConversationId = useRef<number | undefined>(undefined);
  const lastBoundContactId = useRef<number | null>(null);
  useEffect(() => {
    if (!conversationId) {
      lastSyncedConversationId.current = undefined;
      lastBoundContactId.current = null;
    }
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId || !conversation || conversation.id !== conversationId) return;
    const bound = conversation.contactId != null && conversation.contactId > 0 ? conversation.contactId : null;
    const opened = lastSyncedConversationId.current !== conversationId;
    const attached = bound != null && lastBoundContactId.current !== bound;
    lastSyncedConversationId.current = conversationId;
    lastBoundContactId.current = bound;
    if (!opened && !attached) return;
    setSelectedContactId(bound);
    setContactExtendedMode(Boolean(conversation.contactExtendedMode));
    if (bound != null) saveContactExtendedMode(bound, Boolean(conversation.contactExtendedMode));
  }, [conversationId, conversation]);

  const persistContactExtendedMode = useCallback(
    async (next: boolean) => {
      setContactExtendedMode(next);
      if (selectedContactId != null) {
        saveContactExtendedMode(selectedContactId, next);
      }
      if (conversationId) {
        try {
          await fetch(`/api/openai/conversations/${conversationId}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              ...getAuthHeaders(),
            },
            body: JSON.stringify({
              title: conversation?.title?.trim() || 'Чат',
              contactExtendedMode: next,
            }),
          });
          await queryClient.invalidateQueries({
            queryKey: getGetOpenaiConversationQueryKey(conversationId),
          });
          await queryClient.invalidateQueries({
            queryKey: getListOpenaiConversationsQueryKey(),
          });
        } catch {
          /* ignore */
        }
      }
    },
    [selectedContactId, conversationId, conversation?.title, queryClient],
  );

  useEffect(() => {
    if (selectedContactId === null) {
      setContactExtendedMode(false);
    }
  }, [selectedContactId]);

  useEffect(() => {
    if (conversationId) {
      setOnboardingPhase(null);
    }
  }, [conversationId]);


  const finishChatOnboarding = useCallback(() => {
    try {
      localStorage.setItem(CHAT_ONBOARDING_STORAGE_KEY, '1');
    } catch {
      /* ignore */
    }
    setOnboardingPhase(null);
  }, []);

  const handleOnboardingNext = useCallback(() => {
    try {
      localStorage.setItem(CHAT_ONBOARDING_STORAGE_KEY, '1');
    } catch {
      /* ignore */
    }
    setOnboardingPhase(null);
  }, []);

  useEffect(() => {
    if (tetiaEntry.skipIntro) markSkipIntroPopups(getSessionId());
  }, [tetiaEntry.skipIntro]);

  useEffect(() => {
    if (skipIntroPopups) return;
    if (conversationId) return;
    if (!freshOnboarding) return;
    if (contactsCount === null) return;
    try {
      if (localStorage.getItem(CHAT_ONBOARDING_STORAGE_KEY) === '1') return;
    } catch {
      return;
    }
    // New tutorial covers this content — skip old overlay until tutorial is done
    if (!isTutorialDone()) return;
    if (isLoggedIn && contactsCount > 0) return;
    if (onboardingPhase !== null) return;

    const t = window.setTimeout(() => setOnboardingPhase('step2'), 450);
    return () => window.clearTimeout(t);
  }, [conversationId, contactsCount, freshOnboarding, isLoggedIn, onboardingPhase, skipIntroPopups]);

  useEffect(() => {
    const loadContacts = async () => {
      try {
        const res = await fetch('/api/contacts', { headers: getAuthHeaders() });
        if (!res.ok) return;
        const rows = (await res.json()) as Array<{
          id: number;
          name: string;
          relation?: string | null;
          gender?: string | null;
          sex?: string | null;
        }>;
        const next: Record<number, string> = {};
        const nextNames: Record<number, string> = {};
        const nextGender: Record<number, Gender> = {};
        for (const row of rows) {
          next[row.id] = row.relation || '';
          nextNames[row.id] = row.name || '';
          nextGender[row.id] = resolveGender(row.gender ?? row.sex ?? null);
        }
        setContactRelationById(next);
        setContactNameById(nextNames);
        setContactGenderById(nextGender);
      } catch {
        /* ignore */
      }
    };
    void loadContacts();
  }, []);

  useLayoutEffect(() => {
    resizeComposer();
  }, [inputValue]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth) return;
      width = el.clientWidth;
      resizeComposer();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!pendingScrollAfterSendRef.current) return;
    // Если пользователь уже отключил автоследование — не принудительно скроллим.
    if (!autoScrollEnabledRef.current) {
      pendingScrollAfterSendRef.current = false;
      return;
    }
    const container = messagesScrollRef.current;
    if (!container) {
      pendingScrollAfterSendRef.current = false;
      return;
    }
    const rows = container.querySelectorAll('[data-chat-row]');
    if (rows.length < 2) {
      pendingScrollAfterSendRef.current = false;
      return;
    }
    const last = rows[rows.length - 1] as HTMLElement;
    const prev = rows[rows.length - 2] as HTMLElement;
    if (prev.dataset.chatRow !== 'user' || last.dataset.chatRow !== 'assistant') {
      pendingScrollAfterSendRef.current = false;
      return;
    }
    pendingScrollAfterSendRef.current = false;
    alignScrollAfterUserSend(container, prev, last);
  }, [localMessagesForView.length, conversation?.messages]);

  // Tracks the character length of the streaming assistant message.
  // Changes every ~30 ms batch-commit, so the scroll useLayoutEffect below
  // fires at that cadence — giving smooth continuous scroll instead of
  // ratcheting only at \n\n paragraph boundaries.
  const streamingContentLength = useMemo(() => {
    if (!isStreamVisibleHere) return 0;
    const last = localMessagesForView[localMessagesForView.length - 1];
    if (!last || last.role !== 'assistant') return 0;
    return (last.content || '').length;
  }, [isStreamVisibleHere, localMessagesForView]);

  // Во время стрима: простой scroll до низа при каждом обновлении контента.
  useLayoutEffect(() => {
    if (!isStreamVisibleHere || !autoScrollEnabledRef.current) return;
    const container = messagesScrollRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [isStreamVisibleHere, streamingContentLength]);

  // Если пользователь прокручивает в прошлое — отключаем автоследование; если возвращается к низу — снова включаем.
  useEffect(() => {
    const container = messagesScrollRef.current;
    if (!container) return;

    const onScroll = () => {
      const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
      autoScrollEnabledRef.current = distanceFromBottom < 80;
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => container.removeEventListener('scroll', onScroll);
  }, []);

  const isYearReading = displayMessages[0]?.role === 'assistant' &&
    (tetiaEntry.conversationId === conversationId ||
      (skipIntroPopups && conversation?.title === '2027'));
  const openReadingAtTop = isYearReading && displayMessages.length === 1;
  const yearReadingScreen = isYearReading && !feedOpen;

  useLayoutEffect(() => {
    if (!conversationId || isLoading || !displayMessages.length) return;
    if (isProfileLoading && conversation?.title === '2027' && !openReadingAtTop) return;
    if (initialOpenScrolledConversationRef.current === conversationId) return;
    const container = messagesScrollRef.current;
    if (!container) return;
    if (openReadingAtTop) {
      container.scrollTop = 0;
      autoScrollEnabledRef.current = false;
      initialOpenScrolledConversationRef.current = conversationId;
      return;
    }
    const frame = requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
      initialOpenScrolledConversationRef.current = conversationId;
    });
    return () => cancelAnimationFrame(frame);
  }, [conversationId, isLoading, displayMessages.length, openReadingAtTop, isProfileLoading, conversation?.title]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      // iPad/Safari: after app resume textarea layout/focus can get stuck.
      requestAnimationFrame(() => {
        resizeComposer();
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(POST_PAYMENT_REGISTER_NUDGE_KEY) === '1' && !isLoggedIn) {
        setShowPostPaymentRegisterNudge(true);
      }
    } catch {
      /* ignore */
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (isLoggedIn) {
      try {
        sessionStorage.removeItem(POST_PAYMENT_REGISTER_NUDGE_KEY);
      } catch {
        /* ignore */
      }
      setShowPostPaymentRegisterNudge(false);
      setPostPaymentAppliedCredits(null);
      setPostPaymentStatus(null);
    }
  }, [isLoggedIn]);

  // Tutorial: profile open on step 7 (регистрация); closed on steps 1–6
  useEffect(() => {
    if (!tutorialActive) return;
    if (tutorialStep === 7) {
      if (showHistory) setShowHistory(false);
      if (!showProfile) setShowProfile(true);
      return;
    }
    if (tutorialStep >= 1 && tutorialStep <= 6 && showProfile) {
      setShowProfile(false);
    }
  // showProfile / showHistory intentionally excluded to avoid re-trigger loops
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tutorialStep, tutorialActive]);

  const checkPayment = useCallback(async () => {
      closePaywall();
      setPostPaymentStatus('checking');
      toast({
        title: 'Проверяем оплату',
        description: 'Сверяем зачисление запросов.',
      });

      let applied = 0;
      let reconcileFailed = false;
      try {
        const res = await fetch('/api/billing/payments/reconcile', {
          method: 'POST',
          headers: getAuthHeaders(),
        });
        if (res.ok) {
          const payload = (await res.json()) as { applied?: number };
          applied = typeof payload.applied === 'number' ? payload.applied : 0;
        } else {
          reconcileFailed = true;
        }
      } catch {
        reconcileFailed = true;
      }

      await queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });

      const credited = !reconcileFailed && applied > 0;
      setPostPaymentAppliedCredits(credited ? applied : null);
      setPostPaymentStatus(credited ? 'credited' : 'unconfirmed');

      const loggedIn = Boolean(getToken());
      if (credited) {
        toast({
          title: 'Запросы зачислены',
          description: `Пакет зачислен: +${applied} запросов. Вопрос остался в поле — можно отправить его снова.`,
        });
      } else {
        toast({
          title: 'Зачисление пока не подтверждено',
          description: reconcileFailed
            ? 'Не удалось проверить оплату. Повторите проверку чуть позже.'
            : 'Новых зачислений пока нет. Если оплата прошла, проверьте баланс ещё раз чуть позже.',
        });
      }

      if (credited && !loggedIn) {
        try {
          sessionStorage.setItem(POST_PAYMENT_REGISTER_NUDGE_KEY, '1');
        } catch {
          /* ignore */
        }
        setShowPostPaymentRegisterNudge(true);
      }
  }, [closePaywall, queryClient]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') !== 'success') return;
    params.delete('payment');
    const qs = params.toString();
    const path = window.location.pathname;
    window.history.replaceState({}, '', qs ? `${path}?${qs}` : path);
    void checkPayment();
  }, [checkPayment]);

  const paymentReturnRef = useRef(
    typeof window !== 'undefined'
      && new URLSearchParams(window.location.search).get('payment') === 'success',
  );

  useEffect(() => {
    const draft = readPaymentDraft();
    if (!draft) return;

    if (
      draft.conversationId
      && conversationId !== draft.conversationId
      && (!conversationId || paymentReturnRef.current)
    ) {
      const search = window.location.search;
      setLocation(`/chat/${draft.conversationId}${search}`, { replace: true });
      return;
    }

    if (draft.conversationId && conversationId !== draft.conversationId) return;
    setInputValue((prev) => (prev.trim() ? prev : draft.text));
    if (draft.contactId != null) {
      setSelectedContactId(draft.contactId);
      setContactExtendedMode(draft.contactExtendedMode);
    }
    requestAnimationFrame(() => resizeComposer());
  }, [conversationId, paywallState?.open, setLocation]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('onboardingBlocked') !== '1') return;

    params.delete('onboardingBlocked');
    const qs = params.toString();
    const path = window.location.pathname;
    window.history.replaceState({}, '', qs ? `${path}?${qs}` : path);

    let dismissNotice: (() => void) | undefined;
    const notice = toast({
      title: 'Этот аккаунт уже настроен',
      description: (
        <div className="mt-1 space-y-2">
          <p>Для создания нового профиля необходимо выйти из текущего аккаунта.</p>
          <button
            type="button"
            onClick={() => {
              logout();
              dismissNotice?.();
            }}
            className="inline-flex h-8 items-center justify-center rounded-md border-0 px-3 text-sm font-semibold bg-gradient-to-r from-[#c9a227] via-[#e8d18c] to-[#f4e4a8] text-[#1a1508] hover:brightness-105"
          >
            Выйти
          </button>
        </div>
      ),
    });
    dismissNotice = notice.dismiss;
  }, [logout]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('authError');
    if (!authError) return;

    params.delete('authError');
    const qs = params.toString();
    const path = window.location.pathname;
    window.history.replaceState({}, '', qs ? `${path}?${qs}` : path);

    let message = authError;
    try {
      message = decodeURIComponent(authError);
    } catch {
      /* keep raw */
    }

    toast({
      title: 'Вход не удался',
      description: message,
      variant: 'destructive',
    });
  }, []);

  const dismissPostPaymentNudge = () => {
    try {
      sessionStorage.removeItem(POST_PAYMENT_REGISTER_NUDGE_KEY);
    } catch {
      /* ignore */
    }
    setShowPostPaymentRegisterNudge(false);
    setPostPaymentAppliedCredits(null);
    setPostPaymentStatus(null);
  };

  const handleRetry = async (errorMsgId: number, userContent: string, userMsgId?: number) => {
    if (isStreaming) return;
    const toRemove = [errorMsgId];
    if (userMsgId != null) toRemove.push(userMsgId);
    removeLocalMessages(toRemove);
    pendingScrollAfterSendRef.current = true;
    autoScrollEnabledRef.current = true;
    trySendHaptic(lastSendHapticAtRef);
    try {
      const newConvId = await sendMessage(userContent, selectedContactId, contactExtendedMode, conversationId, undefined, !!solarPlaque || /соляр/i.test(userContent));
      if (newConvId) clearPaymentDraft();
      else {
        const draft = readPaymentDraft();
        if (draft?.text) setInputValue(draft.text);
      }
      if (!conversationId && newConvId) {
        setLocation(`/chat/${newConvId}`, { replace: true });
      }
    } catch {
      pendingScrollAfterSendRef.current = false;
    }
  };

  const handleUrgentSupport = async () => {
    // Best-effort signal, then open the Support form (M1 ticket intake + auto-reply).
    try {
      await fetch('/api/support/urgent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ sessionId: getSessionId(), conversationId, failureCount }),
      });
    } catch {
      /* ignore */
    }
    const q = new URLSearchParams();
    if (conversationId != null) q.set('conversationId', String(conversationId));
    q.set('failureCount', String(failureCount));
    setLocation(`/support?${q.toString()}`);
  };

  const inputTooLong = inputValue.length > MAX_CHAT_MESSAGE_CHARS;
  const quotaProfile = me as (typeof me & MeQuota) | undefined;
  const availableRequests = getAvailableRequests(quotaProfile);
  const nextRequestCost = getRequestCost(inputValue, selectedContactId, contactExtendedMode);
  const pendingCity = conversation?.messages.at(-1) as (Delivery & { solarCard?: CityPrompt }) | undefined;
  const viewContactId = selectedContactId ?? (
    conversation?.contactId != null && conversation.contactId > 0 ? conversation.contactId : null
  );
  const cityCard = pendingCity?.subject === (viewContactId == null ? "subject:self" : "subject:contact:" + viewContactId)
    ? pendingCity.solarCard : undefined;
  const solarCardKey = cityCard ? `${cityCard.deliveryId}:${cityCard.selectedYear ?? ""}:${cityCard.step ?? "city"}:${cityCard.confirmDate ?? ""}` : "";
  const scrolledSolarCard = useRef("");
  useLayoutEffect(() => {
    if (!solarCardKey || scrolledSolarCard.current === solarCardKey) return;
    const container = messagesScrollRef.current;
    const card = container?.querySelector("[data-solar-card]") as HTMLElement | null;
    if (!container || !card) return;
    scrolledSolarCard.current = solarCardKey;
    const top = topWithinScrollParent(card, container);
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = Math.max(0, Math.min(top - 8, maxScroll));
  }, [solarCardKey, conversation?.messages, localMessagesForView.length]);
  const cityPreflight = !!cityCard || /соляр(?!н\S*\s+дуг)|солнечн\S*\s+возвращени|solar return/i.test(inputValue);
  const cannotAffordNext =
    !cityPreflight && Boolean(inputValue.trim())
    && availableRequests != null
    && Number.isFinite(availableRequests)
    && nextRequestCost > availableRequests;
  const basicContactCost = getRequestCost(inputValue, selectedContactId, false);
  const canSwitchToBasic =
    selectedContactId != null
    && contactExtendedMode
    && cannotAffordNext
    && availableRequests != null
    && basicContactCost <= availableRequests;

  const canAffordText = (text: string) => {
    const available = getAvailableRequests(quotaProfile);
    if (available == null || !Number.isFinite(available)) return true;
    return getRequestCost(text, selectedContactId, contactExtendedMode) <= available;
  };

  const handleFollowUpSelect = async (prompt: string) => {
    if (!prompt.trim() || isStreaming) return;
    if (!canAffordText(prompt)) {
      toast({
        title: 'Не хватает запросов',
        description: 'Сократите вопрос или пополните пакет.',
      });
      return;
    }
    trySendHaptic(lastSendHapticAtRef);
    pendingScrollAfterSendRef.current = true;
    autoScrollEnabledRef.current = true;
    try {
      const newConvId = await sendMessage(prompt.trim(), selectedContactId, contactExtendedMode, conversationId, undefined, !!solarPlaque || !!cityCard || /соляр/i.test(prompt));
      if (newConvId) clearPaymentDraft();
      else {
        const draft = readPaymentDraft();
        if (draft?.text) setInputValue(draft.text);
      }
      if (!conversationId && newConvId) {
        setLocation(`/chat/${newConvId}`, { replace: true });
      }
    } catch {
      pendingScrollAfterSendRef.current = false;
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending.current) return;
    sending.current = true;
    try {
      await submitQuestion();
    } finally {
      sending.current = false;
    }
  };

  const chooseCity = async (place: SolarPlace) => {
    if (!cityCard || isStreaming || sending.current) return;
    sending.current = true;
    try {
      await sendMessage(cityCard.original, selectedContactId, contactExtendedMode, conversationId,
        { deliveryId: cityCard.deliveryId, place, year: cityCard.selectedYear }, true);
    } finally { sending.current = false; }
  };
  const choosePeriod = async (year: number) => {
    if (!cityCard || isStreaming || sending.current) return;
    sending.current = true;
    try {
      await sendMessage(cityCard.original, selectedContactId, contactExtendedMode, conversationId,
        { deliveryId: cityCard.deliveryId, year }, true);
    } finally { sending.current = false; }
  };
  const submitQuestion = async () => {
    if (!inputValue.trim() || isStreaming || inputTooLong) return;
    if (!cityPreflight && !canAffordText(inputValue)) {
      toast({
        title: 'Не хватает запросов',
        description: 'Сократите вопрос или пополните пакет.',
      });
      return;
    }
    if (!skipIntroPopups && needsConsent) {
      if (!consentOpen || !acceptLegal) {
        inputRef.current?.blur();
        setConsentOpen(true);
        return;
      }
      setSavingConsent(true);
      setConsentError(false);
      const saved = await recordConsent();
      setSavingConsent(false);
      if (!saved) {
        setConsentError(true);
        return;
      }
      setNeedsConsent(false);
      setConsentOpen(false);
    }
    setFeedOpen(false);
    trySendHaptic(lastSendHapticAtRef);
    const text = inputValue.trim();
    // A 402 can create an empty conversation before the payment redirect.
    // The exact, unedited week prompt identifies the same review after a reload.
    const review = !selectedContactId && (!conversationId || readPaymentDraft()?.text === text)
      ? weekReviewKey(owner, text) : null;
    if (review) {
      try {
        const previous = Number(localStorage.getItem(review));
        if (previous > 0) {
          clearPaymentDraft();
          setInputValue('');
          setLocation(`/chat/${previous}`);
          return;
        }
      } catch { /* the answer remains available in chat history */ }
    }
    setInputValue('');
    requestAnimationFrame(() => resizeComposer());
    pendingScrollAfterSendRef.current = true;
    // При новом сообщении включаем автоследование заново.
    autoScrollEnabledRef.current = true;
    try {
      const resume = cityCard && !leavesSolarPlace(text) ? cityCard : undefined;
      const newConvId = await sendMessage(resume?.original ?? text, selectedContactId, contactExtendedMode, conversationId,
        resume ? { deliveryId: resume.deliveryId, answer: text, year: resume.selectedYear } : undefined,
        !!resume || !!solarPlaque || /соляр/i.test(text));
      if (newConvId && review) {
        try { localStorage.setItem(review, String(newConvId)); } catch { /* chat history is still available */ }
      }
      if (newConvId) clearPaymentDraft();
      else {
        const draft = readPaymentDraft();
        if (draft?.text) {
          setInputValue(draft.text);
          requestAnimationFrame(() => resizeComposer());
        }
      }
      if (!conversationId && newConvId) {
        setLocation(`/chat/${newConvId}`, { replace: true });
      }
    } catch {
      pendingScrollAfterSendRef.current = false;
    }
  };

  const copyMessage = async (content: string) => {
    const text = `${content}\n\nСообщение от вашего персонального АстроБота — https://astroai.site`;
    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: 'Скопировано',
        description: 'Текст добавлен в буфер обмена.',
        duration: 1800,
      });
    } catch {
      toast({
        title: 'Не вышло скопировать',
        description: 'Разрешите доступ к буферу обмена в браузере или скопируйте текст вручную.',
      });
    }
  };

  const requestContextSwitch = (nextId: number | null) => {
    setFeedOpen(false);
    if (nextId === selectedContactId) return;
    if (!conversationId || displayMessages.length === 0) {
      setSelectedContactId(nextId);
      if (nextId != null) {
        setContactExtendedMode(loadContactExtendedMode(nextId));
      }
      return;
    }
    setShowHistory(false);
    setShowProfile(false);
    setContextSwitchTargetId(nextId);
  };

  const applyContextSwitch = (mode: 'continue' | 'new') => {
    const nextId = contextSwitchTargetId;
    setContextSwitchTargetId(undefined);
    if (typeof nextId === 'undefined') return;
    if (mode === 'new' && conversationId) {
      setSelectedContactId(nextId);
      if (nextId != null) {
        setContactExtendedMode(loadContactExtendedMode(nextId));
      } else {
        setContactExtendedMode(false);
      }
      setLocation('/chat');
      return;
    }
    setSelectedContactId(nextId);
    if (nextId != null) {
      setContactExtendedMode(loadContactExtendedMode(nextId));
    }
  };

  // IDs of messages added during this session (not loaded from DB) — they get a fade-in entry
  const localMsgIdSet = useMemo(() => new Set(localMessages.map((m) => m.id)), [localMessages]);
  const streamingLocalMessageId = isStreamVisibleHere
    ? localMessagesForView[localMessagesForView.length - 1]?.id
    : undefined;

  const isNew = !conversationId && displayMessages.length === 0;
  const showContactModePicker =
    selectedContactId != null && displayMessages.length === 0 && !isLoading;
  const showContactChatHeader =
    selectedContactId != null && displayMessages.length > 0;
  const selectedContactName =
    selectedContactId != null ? contactNameById[selectedContactId] || 'Контакт' : '';
  const selectedRelation = selectedContactId != null ? (contactRelationById[selectedContactId] || '') : '';
  const selectedKind = detectContactKind(selectedRelation);
  const selectedProfileGender = selectedContactId != null ? (contactGenderById[selectedContactId] || 'unknown') : 'unknown';
  const contactGender: Gender = selectedProfileGender !== 'unknown'
    ? selectedProfileGender
    : detectGenderByRelation(selectedRelation);
  const contactPromptSet: QuickPrompt[] = selectedKind === 'husband'
    ? partnerPrompts(contactGender)
    : selectedKind === 'boss'
      ? bossPrompts(contactGender)
      : selectedKind === 'child'
        ? childPrompts(contactGender)
        : [
          { label: 'Совместимость', prompt: 'Расскажи о нашей совместимости' },
          { label: 'Таланты', prompt: 'Какие у этого человека сильные аспекты?' },
          { label: 'Здоровье', prompt: 'Что у этого человека по здоровью?' },
          { label: 'Что сейчас', prompt: 'Какой период сейчас у этого человека?' },
          { label: 'Общение', prompt: 'Как лучше выстроить контакт с этим человеком?' },
        ];

  const showQuickPrompts = !isLoading && displayMessages.length === 0 && !showPostPaymentRegisterNudge;
  const paymentDraft = readPaymentDraft();
  const showPostPaymentGuestHero =
    showPostPaymentRegisterNudge
    && !isLoggedIn
    && isNew
    && !isLoading
    && selectedContactId == null
    && !paymentDraft
    && conversationId == null;
  const showPostPaymentChatNudge =
    showPostPaymentRegisterNudge && !isLoggedIn && !showPostPaymentGuestHero;
  const showSelfEmptyHero =
    isNew && !isLoading && selectedContactId == null && !showPostPaymentGuestHero;
  const lastEntry = useRef<string | null>(null);
  const handledNewChat = useRef(0);
  useLayoutEffect(() => {
    if (conversationId) {
      lastEntry.current = null;
      return;
    }
    if (!showSelfEmptyHero || feedOpen) return;
    const entry = `${owner}:${newChatCount}`;
    if (lastEntry.current === entry) return;
    lastEntry.current = entry;
    setStarter(nextChatStarter(owner, handledNewChat.current !== newChatCount));
    handledNewChat.current = newChatCount;
  }, [conversationId, showSelfEmptyHero, feedOpen, owner, newChatCount]);
  const showReturningHome = showSelfEmptyHero && !freshOnboarding && !starter;
  const promptsBelowWelcome = showSelfEmptyHero && !starter;
  const quickPrompts = showQuickPrompts && !feedOpen && !isStreamVisibleHere && (
    <ChatQuickPromptSlider
      prompts={selectedContactId != null ? contactPromptSet : selfPrompts()}
      onSelect={setInputValue}
      reduceMotion={reduceMotion}
      variant={selectedContactId == null ? 'starter' : 'default'}
    />
  );

  useEffect(() => {
    followUpFetchAbortRef.current?.abort();
    followUpFetchAbortRef.current = null;
    followUpFetchedKeyRef.current = null;
    setLlmFollowUp(null);
    wasStreamingOnThisChatRef.current = false;
  }, [conversationId]);

  useEffect(() => {
    if (isStreamVisibleHere && isStreaming) {
      followUpFetchAbortRef.current?.abort();
      followUpFetchedKeyRef.current = null;
      setLlmFollowUp(null);
      wasStreamingOnThisChatRef.current = true;
    }
  }, [isStreamVisibleHere, isStreaming]);

  useEffect(() => {
    const streamingHere = isStreamVisibleHere && isStreaming;
    if (streamingHere) return;
    if (!wasStreamingOnThisChatRef.current) return;
    wasStreamingOnThisChatRef.current = false;

    if (!conversationId) return;

    const last = displayMessages[displayMessages.length - 1];
    if (!last || last.role !== 'assistant' || !last.content?.trim()) return;
    if (isErrorMessage(String(last.content))) return;

    const lastUser = [...displayMessages]
      .reverse()
      .find((m) => m.role === 'user' && m.content?.trim());
    const userText = lastUser ? String(lastUser.content).trim() : '';
    const assistantText = String(last.content).trim();
    const assistantKey = buildFollowUpAssistantKey(conversationId, assistantText);

    if (followUpFetchedKeyRef.current === assistantKey) return;
    followUpFetchedKeyRef.current = assistantKey;

    const ac = new AbortController();
    followUpFetchAbortRef.current = ac;
    const convId = conversationId;

    setLlmFollowUp({
      key: assistantKey,
      messageId: last.id,
      chips: [],
      status: 'loading',
    });

    void (async () => {
      try {
        const chips = await fetchFollowUpChipsFromApi({
          conversationId: convId,
          userText,
          assistantText,
          contactId: selectedContactId,
          contactExtendedMode,
          messageId: last.id > 0 ? last.id : null,
          signal: ac.signal,
        });
        if (conversationIdRef.current !== convId) return;
        if (followUpFetchedKeyRef.current !== assistantKey) return;
        setLlmFollowUp({
          key: assistantKey,
          messageId: last.id,
          chips,
          status: 'done',
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (conversationIdRef.current !== convId) return;
        if (followUpFetchedKeyRef.current !== assistantKey) return;
        setLlmFollowUp({
          key: assistantKey,
          messageId: last.id,
          chips: [],
          status: 'error',
        });
      }
    })();
  }, [
    isStreaming,
    isStreamVisibleHere,
    conversationId,
    displayMessages,
    selectedContactId,
    contactExtendedMode,
  ]);

  useEffect(() => {
    if (!llmFollowUp || !conversationId) return;
    const last = displayMessages[displayMessages.length - 1];
    if (!last || last.role !== 'assistant' || !last.content?.trim()) return;
    const key = buildFollowUpAssistantKey(conversationId, String(last.content));
    if (key !== llmFollowUp.key || llmFollowUp.messageId === last.id) return;
    setLlmFollowUp((prev) => (prev ? { ...prev, messageId: last.id } : prev));
  }, [displayMessages, conversationId, llmFollowUp]);

  const lastFollowUp = useMemo(() => {
    if (isLoading || (isStreamVisibleHere && isStreaming)) {
      return { messageId: null as number | null, chips: [] as ReturnType<typeof buildFollowUpChips> };
    }
    const last = displayMessages[displayMessages.length - 1];
    if (!last || last.role !== 'assistant' || !last.content?.trim() || isErrorMessage(last.content)) {
      return { messageId: null, chips: [] };
    }
    if (openReadingAtTop) {
      const questions = [
        ['✨', 'Какой месяц станет для меня поворотным?'],
        ['💰', 'Где меня ждут деньги в 2027 году?'],
        ['❤️', 'Что изменится в личной жизни?'],
        ['⚠️', 'Когда мне стоит быть осторожнее?'],
        ['🚀', 'Какую возможность нельзя упустить?'],
      ];
      return {
        messageId: last.id,
        chips: questions.map(([icon, prompt], index) => ({
          intentId: `tetia.2027.${index}`, label: `${icon} ${prompt}`, prompt,
        })),
      };
    }
    const userMessages = displayMessages
      .filter((m) => m.role === 'user' && m.content?.trim())
      .map((m) => String(m.content).trim());
    const heuristicChips = buildFollowUpChips(String(last.content), userMessages, {
      hasContact: selectedContactId != null,
    });
    const assistantKey =
      conversationId != null
        ? buildFollowUpAssistantKey(conversationId, String(last.content))
        : null;
    const llm =
      assistantKey && llmFollowUp?.key === assistantKey ? llmFollowUp : null;

    let chips = heuristicChips;
    if (llm?.status === 'done' && llm.chips.length > 0) {
      chips = llm.chips;
    }

    return { messageId: last.id, chips };
  }, [
    openReadingAtTop,
    displayMessages,
    isLoading,
    isStreamVisibleHere,
    isStreaming,
    selectedContactId,
    conversationId,
    llmFollowUp,
  ]);

  const lastUserQuestion = useMemo(() => {
    const lastUser = [...displayMessages]
      .reverse()
      .find((m) => m.role === 'user' && m.content?.trim());
    return lastUser?.content?.trim() || '';
  }, [displayMessages]);

  const saveOfferKey =
    conversationId && lastFollowUp.messageId != null && lastUserQuestion
      ? `${conversationId}:${lastFollowUp.messageId}`
      : null;
  const showSaveSituationOffer =
    Boolean(saveOfferKey)
    && !isStreaming
    && saveOfferDismissedKey !== saveOfferKey
    && !isSavedSituationOfferDismissed(saveOfferKey || '')
    && !(
      savedSituation
      && savedSituation.conversationId === conversationId
      && savedSituation.question === lastUserQuestion
    );

  useEffect(() => {
    if (!conversationId) return;
    if (!consumeSavedSituationOpen(conversationId)) return;
    const item = readSavedSituation();
    if (!item || item.conversationId !== conversationId) return;
    setInputValue(savedSituationFollowUpPrompt(item.question));
    if (item.contactId != null) {
      setSelectedContactId(item.contactId);
      setContactExtendedMode(item.contactExtendedMode);
    }
    requestAnimationFrame(() => resizeComposer());
  }, [conversationId]);

  const saveCurrentSituation = (delayDays: SavedSituationDelayDays) => {
    if (!conversationId || !lastUserQuestion) return;
    const next = writeSavedSituation({
      question: lastUserQuestion,
      conversationId,
      contactId: selectedContactId,
      contactExtendedMode,
      delayDays,
    });
    if (next) setSavedSituation(next);
  };

  const openSavedSituation = () => {
    const item = savedSituation ?? readSavedSituation();
    if (!item) return;
    if (item.conversationId !== conversationId && (inputValue.trim() || isStreaming || readPaymentDraft())) {
      toast({ title: 'Сначала завершите текущий вопрос в чате' });
      return;
    }
    setFeedOpen(false);
    if (item.conversationId === conversationId) {
      if (!inputValue.trim() && !isStreaming) setInputValue(savedSituationFollowUpPrompt(item.question));
      return;
    }
    markSavedSituationOpen(item.conversationId);
    setLocation(`/chat/${item.conversationId}`);
  };

  return (
    <>
      <AppLayout immersive>
        <div
          className={`chat-scene min-h-0 min-w-0 flex-1 overflow-x-hidden${yearReadingScreen ? ' chat-scene--year-2027' : ''}`}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {yearReadingScreen && <YearReadingDecor scrollRef={messagesScrollRef} />}
          {/* Header */}
          <header className="sticky top-0 z-40 flex min-h-[44px] items-center gap-2 bg-transparent px-3 py-1.5">
            {feedOpen ? (
              <>
                <button
                  type="button"
                  onClick={() => setFeedOpen(false)}
                  className="p-1.5 -ml-1 rounded-full hover:bg-white/5 text-muted-foreground hover:text-foreground transition shrink-0"
                  aria-label="К чату"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <div className="flex-1 flex items-center justify-center gap-2">
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-accent p-[1px]">
                    <div className="w-full h-full rounded-full bg-background flex items-center justify-center overflow-hidden relative">
                      <Sparkles className="w-3.5 h-3.5 text-primary/70 absolute" />
                      <img
                        src={`${import.meta.env.BASE_URL}images/avatar-bot.png`}
                        alt="AstroBot"
                        className="w-full h-full rounded-full object-cover relative z-10"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    </div>
                  </div>
                  <h2 className="font-display font-semibold text-sm">Моя лента</h2>
                </div>
                <div className="w-10 shrink-0" />
              </>
            ) : showContactChatHeader ? (
              <>
                {conversationId ? (
                  <button
                    type="button"
                    onClick={() => setLocation('/chat')}
                    className="p-1.5 -ml-1 rounded-full hover:bg-white/5 text-muted-foreground hover:text-foreground transition shrink-0"
                    aria-label="Назад"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                ) : (
                  <div className="w-8 shrink-0" />
                )}
                <div className="flex-1 min-w-0 flex items-center justify-center gap-2">
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-violet-500 to-purple-700 flex items-center justify-center text-[10px] font-bold text-white shrink-0">
                    {selectedContactName.slice(0, 2).toUpperCase()}
                  </div>
                  <p className="text-sm font-medium truncate">
                    {selectedContactName}
                    {selectedRelation ? (
                      <span className="text-muted-foreground"> · {selectedRelation}</span>
                    ) : null}
                  </p>
                </div>
                <ContactHeaderModeSwitch
                  extended={contactExtendedMode}
                  onChange={(next) => void persistContactExtendedMode(next)}
                  disabled={isStreaming}
                />
              </>
            ) : (
              <>
                {conversationId ? (
                  <button
                    onClick={() => setLocation('/chat')}
                    className="p-1.5 -ml-1 rounded-full hover:bg-white/5 text-muted-foreground hover:text-foreground transition"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                ) : (
                  <div className="w-8" />
                )}

                <div className="flex-1 flex items-center justify-center gap-2">
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-primary to-accent p-[1px]">
                    <div className="w-full h-full rounded-full bg-background flex items-center justify-center overflow-hidden relative">
                      <Sparkles className="w-3.5 h-3.5 text-primary/70 absolute" />
                      <img
                        src={`${import.meta.env.BASE_URL}images/${yearReadingScreen ? 'welcome-astrobot.png' : 'avatar-bot.png'}`}
                        alt="AstroBot"
                        className="w-full h-full rounded-full object-cover relative z-10"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    </div>
                  </div>
                  <h2 className="font-display font-semibold text-sm">AstroBot</h2>
                </div>

                <div className="w-10 shrink-0" />
              </>
            )}
          </header>

          {/* People Panel */}
          <PeoplePanel
            selectedContactId={selectedContactId}
            onSelect={requestContextSwitch}
            onContactsLoaded={setContactsCount}
            onboardingHighlightAdd={onboardingPhase === 'step2'}
          />
          {solarPlaque && !feedOpen && <SolarReadingHeader header={solarPlaque} />}

          {/* Messages */}
          <div
            ref={messagesScrollRef}
            className={`flex-1 min-w-0 overflow-x-hidden overscroll-y-contain [overflow-anchor:none] ${
              feedOpen
                ? 'flex flex-col overflow-hidden px-0 py-0'
                : `overflow-y-auto px-4 py-3 ${
                    showContactModePicker || showSelfEmptyHero || showPostPaymentGuestHero ? 'flex flex-col' : ''
                  }`
            }`}
            onTouchStart={stopAutoScroll}
            onPointerDown={stopAutoScroll}
          >
            {feedOpen ? (
              <LiveFeed embedded saved={savedSituation}
                onChat={() => setFeedOpen(false)}
                onSituation={() => { setFeedOpen(false); openSavedSituation(); }}
                onResolve={() => {
                  if (clearSavedSituation()) setSavedSituation(null);
                  else toast({ title: 'Браузер не смог удалить ситуацию' });
                }}
                onRead={id => {
                  if (id !== conversationId && (inputValue.trim() || isStreaming || readPaymentDraft())) {
                    toast({ title: 'Сначала завершите текущий вопрос в чате' });
                    return;
                  }
                  setFeedOpen(false);
                  setLocation(`/chat/${id}`);
                }}
                onReview={question => {
                  if (readPaymentDraft() || isStreaming) {
                    toast({ title: 'Сначала завершите текущий вопрос в чате' });
                    return;
                  }
                  if (inputValue.trim() && !window.confirm('Заменить неотправленный текст в чате вопросом о неделе?')) return;
                  setFeedOpen(false);
                  if (conversationId) setLocation('/chat');
                  setSelectedContactId(null);
                  setContactExtendedMode(false);
                  startNewQuestion();
                  setInputValue(question);
                  requestAnimationFrame(() => resizeComposer());
                }}
              />
            ) : (
            <div className={`chat-thread flex min-w-0 flex-col ${
              showContactModePicker || showSelfEmptyHero || showPostPaymentGuestHero ? 'min-h-0 flex-1' : ''
            }`}>
            {isLoading && (
              <div className="flex justify-center py-10">
                <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            )}

            {showContactModePicker && (
              <div className="flex flex-1 flex-col items-center justify-center min-h-[min(52vh,440px)] py-6">
                <div className="chat-hero-icon mb-5 flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.06]">
                  <Sparkles className="h-6 w-6 text-primary" />
                </div>
                <ContactAnalysisModeScreen
                  extended={contactExtendedMode}
                  onChange={(next) => void persistContactExtendedMode(next)}
                />
              </div>
            )}

            {showPostPaymentGuestHero && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="chat-hero-welcome flex flex-1 flex-col items-center justify-center pb-12 pt-6 text-center">
                  <div className="mx-auto flex w-full max-w-md flex-col items-center px-2">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 border border-primary/30 text-2xl">
                      {postPaymentStatus === 'credited' ? '✓' : '…'}
                    </div>
                    <h3 className="mb-2 w-full font-display text-lg font-semibold leading-snug text-foreground">
                      {postPaymentStatus === 'checking'
                        ? 'Проверяем оплату'
                        : postPaymentStatus === 'credited'
                          ? 'Запросы зачислены'
                          : 'Зачисление пока не подтверждено'}
                    </h3>
                    <p className="w-full text-[13px] leading-relaxed text-muted-foreground">
                      {postPaymentStatus === 'checking'
                        ? 'Сверяем, поступили ли запросы на баланс.'
                        : postPaymentAppliedCredits != null && postPaymentAppliedCredits > 0
                          ? `Пакет зачислен: +${postPaymentAppliedCredits} запросов. `
                          : 'Баланс пока не изменился. Если оплата прошла, обновите страницу чуть позже. '}
                      Если пройдёте регистрацию, я смогу помнить чаты при входе с другого телефона или браузера.
                    </p>
                    <div className="mt-5 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          dismissPostPaymentNudge();
                          openAuthModal('register');
                        }}
                        className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#c9a227] via-[#e8d18c] to-[#f4e4a8] text-[#1a1508] text-sm font-semibold shadow-sm hover:brightness-105 active:brightness-95 transition touch-manipulation"
                      >
                        Зарегистрироваться
                      </button>
                      <button
                        type="button"
                        onClick={dismissPostPaymentNudge}
                        className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-sm bg-white/5 border border-border hover:bg-white/10 transition touch-manipulation"
                      >
                        Продолжить чат
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {showSelfEmptyHero && starter && (
              <h2 className="my-auto px-2 text-center font-display text-2xl font-medium leading-tight">
                {starter}
              </h2>
            )}
            {showSelfEmptyHero && !starter && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex grow shrink-0 flex-col"
              >
                <div className="mx-auto w-full max-w-md shrink-0" data-tutorial-id="forecast-card">
                  <DailyForecastCard
                    defaultExpanded={freshOnboarding}
                    showErrorState={freshOnboarding}
                    showFollowUps={!freshOnboarding}
                    onAskQuestion={(q) => { setInputValue(q); }}
                  />
                </div>

                <div className="chat-welcome-panel mx-auto flex w-full max-w-md grow flex-col justify-center gap-2 pt-3">
                  <div className="chat-welcome-stage">
                    <div className="flex items-center gap-2">
                      <div className="chat-welcome-mascot">
                        <img src={`${import.meta.env.BASE_URL}images/welcome-astrobot.png`} alt="" width={360} height={240} draggable={false} />
                      </div>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <h3 className="mb-1 font-display text-lg font-semibold leading-tight">
                          {showReturningHome
                            ? profileName ? `С возвращением, ${profileName}!` : 'С возвращением!'
                            : SELF_EMPTY_HEADING}
                        </h3>
                        <p data-tutorial-id={showReturningHome ? undefined : 'free-requests'} className="text-sm leading-snug text-foreground/75">
                          {showReturningHome && lastConversation
                            ? 'Продолжим прошлый разговор или начнём новый?'
                            : SELF_EMPTY_WELCOME}
                        </p>
                      </div>
                    </div>
                    {showReturningHome && lastConversation && (
                      <div className="mx-2 mt-3 border-t border-white/10 pt-2">
                        <button
                          type="button"
                          onClick={() => setLocation(`/chat/${lastConversation.id}`)}
                          className="group flex min-h-11 w-full items-center gap-3 text-left"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-primary group-hover:underline">
                              Продолжить последний разговор
                            </span>
                            <span className="mt-1 line-clamp-2 text-sm text-foreground/85 [overflow-wrap:anywhere]">
                              {lastConversation.title?.trim() || 'Разговор с АстроБотом'}
                            </span>
                          </span>
                          <ChevronLeft className="size-5 shrink-0 rotate-180 text-primary" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            startNewQuestion();
                            inputRef.current?.focus();
                          }}
                          className="mt-1 min-h-11 text-sm font-medium text-primary hover:underline"
                        >
                          + Новый вопрос
                        </button>
                      </div>
                    )}
                  </div>
                  {promptsBelowWelcome && quickPrompts}
                  {showReturningHome && savedSituation && (
                    <button type="button" onClick={openSavedSituation}
                      className="min-h-11 px-2 text-left text-sm text-primary hover:underline">
                      {isSavedSituationDue(savedSituation)
                        ? 'Пора вернуться к сохранённому вопросу'
                        : `Сохранённый вопрос · проверить ${formatSavedSituationDate(savedSituation.checkAt)}`}
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {serverPending && !streamingLocally && <p role="status" className="text-center text-sm">Ответ готовится. Он появится здесь автоматически.</p>}
            {displayMessages.map((msg, idx) => {
              if ((msg as { solarCard?: CityPrompt }).solarCard) {
                return cityCard && !isStreaming ? (
                  <div key={msg.id} data-chat-row="assistant" className="mt-3.5">
                    <SolarCityCard card={cityCard} question={msg.content} busy={isStreaming} onSelect={chooseCity} onPeriod={choosePeriod}/>
                  </div>
                ) : null;
              }
              const delivery = msg as Delivery & { solarHeader?: SolarHeader; method?: string; checking?: boolean };
              const isErrMsg = msg.role === 'assistant' && !!msg.content?.trim() && isErrorMessage(msg.content);
              const precedingUserMsg = displayMessages.slice(0, idx).reverse().find(m => m.role === 'user') ?? null;
              const isStreamingMsg =
                isStreamVisibleHere &&
                msg.role === 'assistant' &&
                msg.id === streamingLocalMessageId &&
                localMsgIdSet.has(msg.id) &&
                idx === displayMessages.length - 1;
              const dayLabel = formatChatDay(msg.createdAt);
              const prevDay = idx > 0 ? formatChatDay(displayMessages[idx - 1]?.createdAt) : '';
              const timeLabel = formatChatTime(msg.createdAt);
              const sameSpeaker = idx > 0 && displayMessages[idx - 1]?.role === msg.role && dayLabel === prevDay;
              const canCopy = !!msg.content?.trim() && !isStreamingMsg;
              return (
              <React.Fragment key={msg.id || idx}>
              {dayLabel && dayLabel !== prevDay && (
                <div className="chat-day-rule" role="separator">
                  <span>{dayLabel}</span>
                </div>
              )}
              {delivery.status === "failed" && msg.role === "user" && (
                <p role="status" className="text-center text-xs text-muted-foreground">Ответ не завершён. Можно повторить запрос.</p>
              )}
              {delivery.subject && delivery.subject !== (selectedContactId ? "subject:contact:" + selectedContactId : "subject:self") && msg.role === "assistant" && (
                <p className="text-center text-xs text-muted-foreground">Ответ для другого профиля</p>
              )}
              <motion.div
                data-chat-row={msg.role}
                initial={localMsgIdSet.has(msg.id) ? { opacity: 0, y: msg.role === 'user' ? 10 : 5 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} ${sameSpeaker ? 'mt-1.5' : 'mt-3.5'}`}
              >
                {msg.role !== 'user' && (
                  sameSpeaker ? (
                    <div className="mr-2.5 w-8 shrink-0" aria-hidden />
                  ) : (
                    <div className="chat-bot-avatar mt-0.5 mr-2.5 shrink-0">
                      <Sparkles className="absolute inset-0 m-auto h-3.5 w-3.5 text-primary/60" />
                      <img
                        src={`${import.meta.env.BASE_URL}images/avatar-bot.png`}
                        alt="Bot"
                        className="relative z-10 h-full w-full object-cover"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    </div>
                  )
                )}
                <div className={msg.role === 'user' ? 'flex max-w-[min(82%,28rem)] min-w-0 flex-col items-end' : 'flex min-w-0 max-w-[min(100%,36rem)] flex-1 flex-col'}>
                  {msg.role !== 'user' && !sameSpeaker && (
                    <p className="mb-1 px-1 text-[11px] tracking-wide text-primary/70">AstroBot</p>
                  )}
                  <div
                    className={`min-w-0 w-fit max-w-full ${
                      msg.role === 'user'
                        ? 'chat-bubble-user rounded-[20px] rounded-br-md px-3.5 py-2.5 break-words overflow-x-hidden'
                        : `chat-bubble-bot rounded-[20px] rounded-bl-md px-4 py-3 break-words overflow-x-hidden [&_pre]:max-w-full [&_pre]:overflow-x-auto streaming-message-content${idx === 0 && isYearReading ? ' year-2027-answer' : ''}`
                    }`}
                    style={msg.role === 'user'
                      ? { fontSize: '15.5px', lineHeight: 1.5, fontWeight: 500 }
                      : { fontSize: '16px', lineHeight: 1.65, fontWeight: 400 }}
                  >
                    {idx === 0 && isYearReading && (
                      <header className="mb-4">
                        <YearReadingBanner />
                        <div className="year-2027-copy">
                        <p>Привет! Меня зовут Астробот, я — твой астрологический подельник 😉</p>
                        <p className="mt-3">Тётя попросила меня посмотреть твой 2027 год. Я посмотрел, вышло круто! Прочитай и задавай мне вопросы.</p>
                        <p className="mt-3">У тебя есть {Number((me as { freeLimit?: number } | undefined)?.freeLimit) === 5 ? '5 бесплатных запросов' : '3 бесплатных запроса'}, которые ты можешь использовать, чтобы влюбиться в меня. Потому что я в тебя уже! 🥰</p>
                        </div>
                      </header>
                    )}
                    {msg.role !== 'user' ? (
                      <>
                      {msg.content?.trim() ? (
                        <AstroMarkdown
                          content={msg.content}
                          isStreaming={isStreamingMsg}
                          onRevealProgress={
                            isStreamingMsg ? onStreamingRevealProgress : undefined
                          }
                        />
                      ) : (
                        isStreamingMsg ? <AnswerProgress
                          solar={delivery.method === "solar" || !!delivery.solarHeader || !!solarPlaque || !!cityCard || /соляр/i.test(precedingUserMsg?.content ?? "")}
                          checking={!!delivery.checking}
                        /> :
                        <div className="flex space-x-1 py-1 not-prose">
                          <svg className="w-1.5 h-1.5 text-primary typing-dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" /></svg>
                          <svg className="w-1.5 h-1.5 text-primary typing-dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" /></svg>
                          <svg className="w-1.5 h-1.5 text-primary typing-dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" /></svg>
                        </div>
                      )}
                      </>
                    ) : (
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                    )}
                    {(timeLabel || canCopy) && (
                      <div className="chat-bubble-meta">
                        {timeLabel && <span className="text-[10px] tabular-nums">{timeLabel}</span>}
                        {canCopy && (
                          <button
                            type="button"
                            onClick={() => copyMessage(String(msg.content))}
                            aria-label="Скопировать"
                            className="chat-copy-btn"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {msg.role === 'assistant' &&
                    !isErrMsg &&
                    !isStreamingMsg &&
                    msg.id === lastFollowUp.messageId &&
                    lastFollowUp.chips.length > 0 && (
                      <FollowUpChips
                        chips={lastFollowUp.chips}
                        disabled={isStreaming}
                        reduceMotion={reduceMotion}
                        onSelect={(chip) => handleFollowUpSelect(chip.prompt)}
                      />
                    )}
                  {msg.role === 'assistant' &&
                    !isErrMsg &&
                    !isStreamingMsg &&
                    msg.id === lastFollowUp.messageId &&
                    showSaveSituationOffer && (
                      <div className="mt-2.5 px-1">
                        <p className="text-[12px] leading-snug text-muted-foreground">
                          Сохранить этот вопрос и вернуться к нему позже. Напоминание останется в этом браузере, без рассылки.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => saveCurrentSituation(3)}
                            className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[12px] text-foreground hover:bg-primary/15"
                          >
                            Через 3 дня
                          </button>
                          <button
                            type="button"
                            onClick={() => saveCurrentSituation(7)}
                            className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[12px] text-foreground hover:bg-primary/15"
                          >
                            Через неделю
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!saveOfferKey) return;
                              dismissSavedSituationOffer(saveOfferKey);
                              setSaveOfferDismissedKey(saveOfferKey);
                            }}
                            className="rounded-full border border-white/10 px-2.5 py-1 text-[12px] text-muted-foreground hover:text-foreground"
                          >
                            Не сейчас
                          </button>
                        </div>
                      </div>
                    )}
                  {msg.role === 'assistant' &&
                    !isErrMsg &&
                    !isStreamingMsg &&
                    msg.id === lastFollowUp.messageId &&
                    savedSituation
                    && savedSituation.conversationId === conversationId
                    && savedSituation.question === lastUserQuestion && (
                      <p className="mt-2 text-[12px] text-muted-foreground">
                        Вопрос сохранён. Проверить {formatSavedSituationDate(savedSituation.checkAt)}.
                      </p>
                    )}
                  {isErrMsg && canCopy && (
                    <div className="mt-1.5 flex gap-1.5 self-start">
                      {precedingUserMsg && (
                        <button
                          type="button"
                          onClick={() => handleRetry(msg.id, String(precedingUserMsg.content), precedingUserMsg.id)}
                          disabled={isStreaming}
                          className="text-[11px] inline-flex items-center gap-1 px-2 py-1 rounded-md border border-primary/40 text-primary hover:bg-primary/10 transition disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Повторить
                        </button>
                      )}
                      {failureCount >= 3 && (
                        <button
                          type="button"
                          onClick={handleUrgentSupport}
                          className="text-[11px] inline-flex items-center gap-1 px-2 py-1 rounded-md border border-destructive/50 text-destructive hover:bg-destructive/10 transition"
                        >
                          🚨 В поддержку
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </motion.div>
              </React.Fragment>
              );
            })}

            {showPostPaymentChatNudge && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex justify-start"
              >
                <div className="chat-bot-avatar mr-2.5 mt-0.5 shrink-0">
                  <Sparkles className="absolute inset-0 m-auto h-3.5 w-3.5 text-primary/60" />
                  <img
                    src={`${import.meta.env.BASE_URL}images/avatar-bot.png`}
                    alt="Bot"
                    className="relative z-10 h-full w-full object-cover"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                </div>
                <div className="chat-bubble-bot min-w-0 max-w-[min(100%,36rem)] flex-1 rounded-[20px] rounded-bl-md px-4 py-3 prose prose-invert prose-p:leading-relaxed prose-sm">
                  <p className="text-sm leading-relaxed">
                    {postPaymentStatus === 'checking'
                      ? `Проверяем оплату.${paymentDraft ? ' Вопрос остался в поле — отправлять его сам не буду.' : ''} `
                      : postPaymentStatus === 'credited' && postPaymentAppliedCredits
                        ? `Зачислено +${postPaymentAppliedCredits} запросов.${paymentDraft ? ' Вопрос остался в поле.' : ''} `
                        : postPaymentStatus === 'unconfirmed'
                          ? `Зачисление пока не подтверждено.${paymentDraft ? ' Вопрос остался в поле.' : ''} `
                          : ''}
                    Если ты пройдешь регистрацию, я смогу помнить твои чаты даже при входе с другого устройства.
                    Сейчас память и пакеты запросов привязаны только к этому браузеру и этому устройству.
                    Если захочешь - можно зарегистрироваться сейчас или через меню (кнопка-бургер) внизу профиля.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={dismissPostPaymentNudge}
                      className="px-3 py-2 rounded-full text-xs bg-white/5 border border-border hover:bg-white/10 transition"
                    >
                      Продолжить чат
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dismissPostPaymentNudge();
                        openAuthModal('register');
                      }}
                      className="px-3 py-2 rounded-full text-xs bg-primary/10 border border-primary/30 text-primary hover:bg-primary/20 transition"
                    >
                      Зарегистрироваться
                    </button>
                  </div>
                </div>
              </motion.div>
            )}

            <div className="h-4 shrink-0" aria-hidden />
            </div>
            )}
          </div>

          {/* Bottom: quick prompts + input + nav */}
          <div className="chat-composer-dock shrink-0">
          <div className="mx-auto w-full max-w-[42rem]" data-tutorial-id="composer-area">
          {!promptsBelowWelcome && quickPrompts}
          <div className="px-4 pb-2 pt-0">
            <p className="pb-1 text-center text-[11px] leading-tight text-muted-foreground/70">
              АстроБот может допускать ошибки. Проверяйте важную информацию.
            </p>
            {postPaymentStatus && (
              <p className="px-1 pb-1 text-[11px] leading-tight text-muted-foreground">
                {postPaymentStatus === 'checking'
                  ? 'Проверяем зачисление…'
                  : postPaymentStatus === 'credited' && postPaymentAppliedCredits
                    ? `Зачислено: +${postPaymentAppliedCredits}`
                    : 'Зачисление пока не подтверждено'}
                {postPaymentStatus === 'unconfirmed' && (
                  <button type="button" className="ml-2 py-1 text-primary underline" onClick={() => void checkPayment()}>
                    Проверить ещё раз
                  </button>
                )}
              </p>
            )}

            {cannotAffordNext && (
              <div className="mb-1.5 rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[12px] leading-snug text-amber-100">
                {availableRequests === 0 ? 'Запросы закончились.' : 'Не хватает запросов.'}
                {nextRequestCost > 1 && !!availableRequests && !canSwitchToBasic && ' Можно сократить вопрос.'}
                <button type="button" className="mt-1 block text-primary hover:underline" onClick={() => {
                  writePaymentDraft({ text: inputValue, conversationId, contactId: selectedContactId, contactExtendedMode });
                  setTopUpOpen(true);
                }}>Пополнить пакет</button>
                {canSwitchToBasic && (
                  <button
                    type="button"
                    onClick={() => void persistContactExtendedMode(false)}
                    className="mt-1 block text-primary hover:underline"
                  >
                    Перейти в базовый режим
                  </button>
                )}
              </div>
            )}
            {inputValue.trim().length >= LONG_QUESTION_CHARS && inputValue.length <= CHAR_COUNTER_THRESHOLD && (
              <div className="mb-1 text-right text-xs tabular-nums text-muted-foreground">
                {inputValue.trim().length} символов · от {LONG_QUESTION_CHARS} вопрос стоит дороже
              </div>
            )}
            {inputValue.length > CHAR_COUNTER_THRESHOLD && (
              <div className={`text-right text-xs mb-1 tabular-nums ${inputValue.length > MAX_CHAT_MESSAGE_CHARS ? 'text-destructive font-medium' : inputValue.length > MAX_CHAT_MESSAGE_CHARS * 0.9 ? 'text-yellow-500' : 'text-muted-foreground'}`}>
                {inputValue.length}/{MAX_CHAT_MESSAGE_CHARS}
              </div>
            )}
            {availableRequests != null && (
              <p className="px-1 pb-1 text-right text-[11px] leading-tight text-muted-foreground">
                Доступно: {formatRequestCount(availableRequests)}
                {inputValue.trim()
                  ? ` · Этот вопрос: ${nextRequestCost}`
                  : ''}
                {inputValue.trim().length >= LONG_QUESTION_CHARS
                  ? ' · длинный вопрос'
                  : ''}
              </p>
            )}
            <form data-tutorial-id="chat-input" onSubmit={handleSend} className="relative flex items-end">
              <textarea
                ref={inputRef}
                value={inputValue}
                onPointerDown={() => {
                  if (isStreaming) return;
                  // iPad/Safari: explicit focus nudge after resume.
                  setTimeout(() => inputRef.current?.focus(), 0);
                }}
                onChange={(e) => {
                  if (paymentDraft && e.target.value.trim() !== paymentDraft.text) clearPaymentDraft();
                  setInputValue(e.target.value);
                  resizeComposer();
                }}
                placeholder={
                  selectedContactId
                    ? contactExtendedMode
                      ? 'Прогноз, этапы отношений, сценарий...'
                      : 'Что с ним сейчас, что между вами...'
                    : 'Напиши свой вопрос...'
                }
                rows={1}
                className="w-full min-h-[52px] max-h-[min(140px,14dvh)] resize-none overflow-y-auto rounded-3xl border border-white/[0.08] bg-white/[0.04] py-3 pl-4 pr-14 text-base text-foreground leading-6 outline-none backdrop-blur-sm transition-colors placeholder:text-muted-foreground focus:border-primary/35 focus:ring-1 focus:ring-primary/30"
                disabled={isStreaming}
              />
              <motion.button
                type="submit"
                disabled={!inputValue.trim() || isStreaming || inputTooLong || cannotAffordNext}
                onPointerDown={() => {
                  if (isStreaming || !inputValue.trim() || inputTooLong || cannotAffordNext) return;
                  trySendHaptic(lastSendHapticAtRef);
                }}
                whileTap={
                  reduceMotion
                    ? undefined
                    : { scale: webVibrateAvailable ? 0.9 : 0.82 }
                }
                whileHover={reduceMotion ? undefined : { scale: webVibrateAvailable ? 1.06 : 1.04 }}
                transition={{ type: 'spring', stiffness: webVibrateAvailable ? 480 : 560, damping: webVibrateAvailable ? 22 : 26 }}
                className="absolute right-2 bottom-2 p-2 bg-primary text-primary-foreground rounded-full ring-offset-2 ring-offset-background hover:bg-primary/90 active:ring-2 active:ring-primary/50 disabled:opacity-50 disabled:cursor-not-allowed transition-[box-shadow] duration-150"
              >
                <Send className="w-4 h-4 ml-0.5" />
              </motion.button>
            </form>
            <Dialog open={consentOpen} onOpenChange={(open) => {
              if (savingConsent) return;
              setConsentOpen(open);
              setAcceptLegal(false);
              setConsentError(false);
            }}>
              <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl p-5" onCloseAutoFocus={(event) => event.preventDefault()}>
                <DialogTitle className="pr-6">Перед первым вопросом</DialogTitle>
                <DialogDescription>Подтверди согласие, чтобы отправить вопрос.</DialogDescription>
                <label className="flex items-start gap-3 text-sm leading-relaxed">
                  <input type="checkbox" className="mt-1 size-5 shrink-0" checked={acceptLegal}
                    disabled={savingConsent} onChange={(e) => setAcceptLegal(e.target.checked)} />
                  <ConsentCheckboxText />
                </label>
                {consentError && <p role="alert" className="text-sm text-destructive">Не удалось сохранить согласие. Попробуй ещё раз.</p>}
                <button type="button" disabled={!acceptLegal || savingConsent} onClick={() => void handleSend()}
                  className="rounded-full bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50">
                  {savingConsent ? 'Сохраняем…' : 'Согласиться и отправить'}
                </button>
                <DialogClose disabled={savingConsent} className="py-2 text-sm">Вернуться к вопросу</DialogClose>
              </DialogContent>
            </Dialog>
          </div>
          </div>
          {/* Nav tabs — part of the unified bottom panel */}
          <div data-bottom-nav className="flex pb-safe">
            <button
              type="button"
              onClick={() => { setFeedOpen(false); if (showProfile) setShowProfile(false); setShowHistory((v) => !v); }}
              data-tutorial-id="nav-history"
              aria-label="История диалогов"
              className={`flex-1 flex flex-col items-center justify-center py-2 min-h-[44px] transition-colors touch-manipulation ${showHistory ? 'text-primary' : 'text-muted-foreground'}`}
            >
              <MessageSquare className="w-5 h-5" />
              <span className="text-[10px] mt-0.5 leading-none">История</span>
            </button>
            <button type="button" onClick={() => { setShowHistory(false); setShowProfile(false); setFeedOpen((v) => !v); }}
              className={`flex min-h-[44px] flex-1 flex-col items-center justify-center py-2 ${feedOpen ? 'text-primary' : 'text-muted-foreground'}`}>
              <BookOpen className="size-5" />
              <span className="mt-0.5 text-[10px] leading-none">Моя лента</span>
            </button>
            <button
              type="button"
              onClick={() => { setFeedOpen(false); if (showHistory) setShowHistory(false); setShowProfile((v) => !v); }}
              data-tutorial-id="nav-profile"
              aria-label="Профиль"
              className={`flex-1 flex flex-col items-center justify-center py-2 min-h-[44px] transition-colors touch-manipulation ${showProfile ? 'text-primary' : 'text-muted-foreground'}`}
            >
              <User className="w-5 h-5" />
              <span className="text-[10px] mt-0.5 leading-none">Профиль</span>
            </button>
          </div>
          </div>
        </div>
      </AppLayout>

      <ProfileSheet
        variant="sheet"
        open={showProfile}
        onClose={() => setShowProfile(false)}
        conversationId={conversationId}
      />

      <HistoryDrawer
        open={showHistory}
        onNewChat={() => {
          setFeedOpen(false);
          setSelectedContactId(null);
          startNewQuestion();
        }}
        onClose={() => setShowHistory(false)}
        onLoginClick={() => setShowAuthModal(true)}
      />

      <AuthModal
        open={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        initialTab="login"
      />

      <PaywallSheet
        open={topUpOpen || Boolean(paywallState?.open)}
        onClose={() => { setTopUpOpen(false); closePaywall(); }}
        reason={paywallState?.message}
      />

      {onboardingPhase ? (
        <ChatOnboardingOverlay
          phase={onboardingPhase}
          onNext={handleOnboardingNext}
          onSkip={finishChatOnboarding}
          reduceMotion={reduceMotion}
        />
      ) : null}

      <PwaInstallBanner
        blocked={tutorialActive || onboardingPhase !== null || showSelfEmptyHero}
      />

      {typeof contextSwitchTargetId !== 'undefined' && (
        <>
          <div
            className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-sm"
            onClick={() => setContextSwitchTargetId(undefined)}
          />
          <div className="fixed left-3 right-3 z-[201] rounded-2xl border border-border bg-card p-4 shadow-2xl" style={{ bottom: 'calc(7rem + env(safe-area-inset-bottom, 0px) + 0.5rem)' }}>
            <p className="text-sm font-medium mb-2">Продолжаем этот же диалог в контексте карты другого человека, или начинаем новый чат?</p>
            <p className="text-xs text-muted-foreground mb-3">
              Выберите удобный вариант для этого переключения.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => applyContextSwitch('continue')}
                className="flex-1 px-3 py-2 rounded-xl bg-primary/10 border border-primary/30 text-primary text-sm hover:bg-primary/20 transition"
              >
                Продолжить этот
              </button>
              <button
                type="button"
                onClick={() => applyContextSwitch('new')}
                className="flex-1 px-3 py-2 rounded-xl bg-card border border-border text-sm hover:border-primary/30 transition"
              >
                Новый чат
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
