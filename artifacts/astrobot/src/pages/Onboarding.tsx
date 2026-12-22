import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation } from 'wouter';
import {
  Sparkles,
  ArrowRight,
  ChevronLeft,
  Calendar,
  Clock,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/DateInput';
import { CityAutocomplete } from '@/components/ui/CityAutocomplete';
import { getGetMeQueryKey, useGetMe, useUpsertMe, UpsertUserBody } from '@workspace/api-client-react';
import { getAuthHeaders } from '@/lib/session';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { FRESH_ONBOARDING_KEY } from '@/context/TutorialContext';
import { ONBOARDING_THEME_COLOR } from '@/lib/onboardingTheme';
import { ConsentCheckboxText, recordConsent } from '@/components/legal/ConsentCheckbox';
import {
  ONBOARDING_INTENT_OPTIONS,
  readOnboardingIntent,
  writeOnboardingIntent,
  type OnboardingIntent,
} from '@/lib/onboarding-intent';

const slideVariants = {
  enter: { x: 40, opacity: 0 },
  center: { x: 0, opacity: 1 },
  exit: { x: -40, opacity: 0 },
};

const ctaButtonClass =
  'rounded-xl min-h-11 text-[15px] font-semibold border-0 bg-gradient-to-r from-[#c9a227] via-[#e0c56a] to-[#edd98a] text-[#1a1508] shadow-[0_8px_20px_rgba(0,0,0,0.28)] hover:brightness-105 transition-[filter,box-shadow] disabled:opacity-50 disabled:shadow-none disabled:hover:brightness-100';

function hasCitySelection(data: UpsertUserBody): boolean {
  return Boolean(
    data.birthPlace?.trim()
      && data.birthLat != null
      && data.birthLng != null
      && Number.isFinite(Number(data.birthLat))
      && Number.isFinite(Number(data.birthLng)),
  );
}

const backLinkClass =
  'w-full text-center text-sm text-muted-foreground hover:text-foreground transition-colors py-1';

function OnboardingShell({
  step,
  icon,
  title,
  subtitle,
  children,
  footer,
  onLogin,
  contentClassName,
}: {
  step: number;
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer: React.ReactNode;
  onLogin: () => void;
  contentClassName?: string;
}) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col px-4">
      <header
        className="onboarding-header relative z-20 shrink-0 bg-transparent pb-2"
        style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))' }}
      >
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
          <button
            type="button"
            onClick={onLogin}
            className="inline-flex min-w-0 items-center gap-0.5 text-left text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ChevronLeft className="h-4 w-4 shrink-0" />
            <span className="truncate">
              Уже есть аккаунт?{' '}
              <span className="text-primary font-medium">Войти</span>
            </span>
          </button>

          <div className="flex shrink-0 flex-col items-end gap-1">
            <div className="flex justify-end gap-1.5">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={cn(
                    'h-1 rounded-full transition-all duration-500',
                    step === i
                      ? 'w-8 bg-primary shadow-[0_0_8px_rgba(212,175,55,0.6)]'
                      : step > i
                        ? 'w-5 bg-primary/40'
                        : 'w-5 bg-white/15',
                  )}
                />
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground/80 whitespace-nowrap">Шаг {step} из 3</p>
          </div>
        </div>
      </header>

      <main
        className={cn(
          'min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2 flex flex-col justify-start',
          contentClassName,
        )}
      >
        <div className="mx-auto my-auto w-full max-w-md py-3 [@media(max-height:640px)]:my-0 [@media(max-height:640px)]:py-1">
          <div className="relative mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-secondary/80 shadow-[0_0_18px_rgba(212,175,55,0.16)] [@media(max-height:640px)]:hidden">
            <div className="relative z-[1] text-primary">{icon}</div>
          </div>
          <h1 className="text-[1.35rem] sm:text-2xl font-display font-semibold text-center mb-1 tracking-tight">{title}</h1>
          <p className="text-muted-foreground text-center text-[13px] mb-3 leading-relaxed">{subtitle}</p>
          {children}
        </div>
      </main>

      <footer
        className="relative z-20 shrink-0 px-2 pt-1"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="mx-auto w-full max-w-md">{footer}</div>
      </footer>
    </div>
  );
}

export default function Onboarding() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, setLocation] = useLocation();
  const { openAuthModal } = useAuth();
  const { data: me, isLoading: isMeLoading } = useGetMe({
    request: { headers: getAuthHeaders() },
    query: { queryKey: getGetMeQueryKey(), retry: 1 },
  });
  const [step, setStep] = useState(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cityError, setCityError] = useState<string | null>(null);
  const [birthTimeUnknown, setBirthTimeUnknown] = useState(false);
  const [isCitySelected, setIsCitySelected] = useState(false);
  const [cityDraft, setCityDraft] = useState('');
  const [acceptLegal, setAcceptLegal] = useState(false);
  const [intent, setIntent] = useState<OnboardingIntent | null>(() => readOnboardingIntent());
  const [formData, setFormData] = useState<UpsertUserBody>({
    name: '',
    birthDate: '',
    birthTime: '',
    birthPlace: '',
    birthLat: undefined,
    birthLng: undefined,
    tonePreferredDepth: 'deep',
    tonePreferredStyle: 'mystical',
  });

  const upsertMutation = useUpsertMe({
    request: { headers: getAuthHeaders() },
  });

  useEffect(() => {
    if (!isMeLoading && me?.onboardingDone) {
      setLocation('/chat?onboardingBlocked=1', { replace: true });
    }
  }, [isMeLoading, me?.onboardingDone, setLocation]);

  useEffect(() => {
    const onDismiss = () => {
      scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('astrobot:keyboard-dismiss', onDismiss);
    return () => window.removeEventListener('astrobot:keyboard-dismiss', onDismiss);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const params = new URLSearchParams(window.location.search);
    root.classList.add('onboarding-route');

    const debug = params.get('onboarding-debug') === '1';
    const iosBgTest = params.get('ios-bg-test') === '1';
    const flatBgTest = params.get('flat-bg-test') === '1';

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const prevThemeColor = themeMeta?.getAttribute('content') ?? null;

    if (!iosBgTest && !flatBgTest) {
      themeMeta?.setAttribute('content', ONBOARDING_THEME_COLOR);
    }

    if (iosBgTest) {
      root.classList.add('ios-bg-test');
      themeMeta?.setAttribute('content', '#ff0000');
    }
    if (flatBgTest) {
      root.classList.add('flat-bg-test');
      console.info(
        '[flat-bg-test] Solid #7a1f5c on .onboarding-screen; gradients/overlays off. '
          + 'If top band remains → not onboarding background.',
      );
    }

    const logEnv = () => {
      const ua = navigator.userAgent;
      const safeProbe = document.createElement('div');
      safeProbe.style.cssText =
        'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);';
      document.body.appendChild(safeProbe);
      const safeCs = getComputedStyle(safeProbe);
      const safeArea = {
        top: safeCs.paddingTop,
        bottom: safeCs.paddingBottom,
      };
      safeProbe.remove();

      console.log('[onboarding env]', {
        displayMode: window.matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser',
        iosStandalone: (navigator as Navigator & { standalone?: boolean }).standalone === true,
        likelyTelegram: /Telegram/i.test(ua),
        themeColorMeta: themeMeta?.getAttribute('content'),
        manifestTheme: ONBOARDING_THEME_COLOR,
        appleStatusBar: 'black-translucent (index.html)',
        viewportFit: 'cover (index.html)',
        safeArea,
        innerHeight: window.innerHeight,
        visualViewport: window.visualViewport
          ? { height: window.visualViewport.height, offsetTop: window.visualViewport.offsetTop }
          : null,
      });
    };

    const probe = (label: string, el: Element | null) => {
      if (!el) return { label, missing: true };
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        label,
        top: Math.round(r.top),
        height: Math.round(r.height),
        bg: cs.backgroundColor,
        transform: cs.transform,
        paddingTop: cs.paddingTop,
      };
    };

    const logLayout = () => {
      console.table([
        probe('html', document.documentElement),
        probe('body', document.body),
        probe('#root', document.getElementById('root')),
        probe('.onboarding-screen', document.querySelector('[data-onboarding-screen]')),
      ]);
      console.log('CSS vars', {
        vvh: getComputedStyle(root).getPropertyValue('--vvh'),
        vvOffsetTop: getComputedStyle(root).getPropertyValue('--vv-offset-top'),
      });
    };

    const logGeometry = () => {
      const screen = document.querySelector<HTMLElement>('[data-onboarding-screen]');
      const vv = window.visualViewport;
      const viewport = {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        outerWidth: window.outerWidth,
        outerHeight: window.outerHeight,
        devicePixelRatio: window.devicePixelRatio,
      };
      const visualViewport = vv
        ? {
            width: vv.width,
            height: vv.height,
            offsetTop: vv.offsetTop,
            offsetLeft: vv.offsetLeft,
            scale: vv.scale,
          }
        : null;

      console.log('[flat-bg-test] viewport', viewport);
      console.log('[flat-bg-test] visualViewport', visualViewport);

      if (!screen) {
        console.warn('[flat-bg-test] .onboarding-screen not found');
        return;
      }

      const r = screen.getBoundingClientRect();
      const cs = getComputedStyle(screen);
      console.log('[flat-bg-test] .onboarding-screen rect', {
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
        bottom: r.bottom,
        right: r.right,
      });
      console.log('[flat-bg-test] .onboarding-screen computed', {
        position: cs.position,
        inset: `${cs.top} ${cs.right} ${cs.bottom} ${cs.left}`,
        width: cs.width,
        height: cs.height,
        minWidth: cs.minWidth,
        minHeight: cs.minHeight,
        maxWidth: cs.maxWidth,
        maxHeight: cs.maxHeight,
        margin: cs.margin,
        padding: cs.padding,
        transform: cs.transform,
        contain: cs.contain,
        overflow: cs.overflow,
        scale: cs.scale,
        boxSizing: cs.boxSizing,
      });

      const parent = screen.parentElement;
      if (parent) {
        const pr = parent.getBoundingClientRect();
        const pcs = getComputedStyle(parent);
        console.log('[flat-bg-test] parent', {
          tag: parent.tagName,
          className: parent.className,
          rect: { top: pr.top, left: pr.left, width: pr.width, height: pr.height },
          transform: pcs.transform,
          overflow: pcs.overflow,
          width: pcs.width,
          height: pcs.height,
        });
      }

      const gaps = visualViewport
        ? {
            gapTop: r.top - visualViewport.offsetTop,
            gapLeft: r.left - visualViewport.offsetLeft,
            gapBottom: visualViewport.offsetTop + visualViewport.height - r.bottom,
            gapRight: visualViewport.offsetLeft + visualViewport.width - r.right,
          }
        : {
            gapTop: r.top,
            gapLeft: r.left,
            gapBottom: window.innerHeight - r.bottom,
            gapRight: window.innerWidth - r.right,
          };
      console.log('[flat-bg-test] gaps vs visual viewport', gaps);
    };

    if (debug) root.classList.add('onboarding-debug');
    if (debug || iosBgTest || flatBgTest) {
      logEnv();
      logLayout();
      window.addEventListener('resize', logLayout);
    }
    if (flatBgTest) {
      logGeometry();
      window.addEventListener('resize', logGeometry);
    }

    return () => {
      window.removeEventListener('resize', logLayout);
      window.removeEventListener('resize', logGeometry);
      root.classList.remove('onboarding-route', 'onboarding-debug', 'ios-bg-test', 'flat-bg-test');
      if (prevThemeColor) themeMeta?.setAttribute('content', prevThemeColor);
      else themeMeta?.setAttribute('content', ONBOARDING_THEME_COLOR);
    };
  }, []);

  const handleNext = () => {
    setErrorMsg(null);
    setStep((s) => s + 1);
  };

  const handleBack = () => {
    setErrorMsg(null);
    setCityError(null);
    setStep((s) => s - 1);
  };

  const canProceedStep2 = Boolean(
    formData.birthDate?.trim() && (birthTimeUnknown || formData.birthTime?.trim()),
  );

  const canBuildChart = hasCitySelection(formData) && isCitySelected;

  const handleComplete = async () => {
    setErrorMsg(null);
    setCityError(null);

    if (!hasCitySelection(formData) || !isCitySelected) {
      setCityError('Выберите город из списка подсказок');
      return;
    }
    if (!acceptLegal) {
      setErrorMsg('Отметьте согласие с офертой и политикой');
      return;
    }

    try {
      const consentSaved = await recordConsent();
      if (!consentSaved) {
        setErrorMsg('Не удалось сохранить согласие. Попробуйте ещё раз.');
        return;
      }
      await upsertMutation.mutateAsync({
        data: {
          ...formData,
          name: formData.name?.trim() || undefined,
          birthTime: birthTimeUnknown ? '12:00' : formData.birthTime,
          birthTimeUnknown,
          onboardingDone: true,
        },
      });
      try {
        sessionStorage.setItem(FRESH_ONBOARDING_KEY, '1');
      } catch {
        /* ignore */
      }
      setLocation('/chat');
    } catch (e) {
      console.error('Onboarding error', e);
      const message = e instanceof Error ? e.message : '';
      if (message.includes('Онбординг уже завершён')) {
        setErrorMsg('Этот аккаунт уже настроен. Переходим в чат.');
        setTimeout(() => setLocation('/chat?onboardingBlocked=1', { replace: true }), 600);
      } else {
        setErrorMsg('Не удалось сохранить данные. Проверьте подключение и попробуйте снова.');
      }
    }
  };

  const scrollFocusedFieldIntoView = (el: HTMLElement | null) => {
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  const screen = (
    <div
      ref={scrollRef}
      data-onboarding-screen
      className="onboarding-screen flex flex-col overflow-hidden"
    >
      <div
        data-onboarding-bg-layer
        className="pointer-events-none absolute inset-0 opacity-[0.1] mix-blend-screen"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.35) 1px, transparent 0)',
          backgroundSize: '48px 48px',
        }}
        aria-hidden
      />

      <div className="onboarding-content">
        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div
              key="step1"
              className="flex flex-col h-full min-h-0"
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.35, ease: 'easeInOut' }}
            >
              <OnboardingShell
                step={1}
                icon={<Sparkles className="h-5 w-5" />}
                title="Сначала посмотрите, какой бывает ответ"
                subtitle="Это пример на вымышленной карте. Ваш разбор появится после даты и города."
                onLogin={() => openAuthModal('login')}
                footer={
                  <Button
                    className={cn('w-full max-w-md mx-auto block', ctaButtonClass)}
                    onClick={handleNext}
                    disabled={!intent}
                  >
                    Продолжить <ArrowRight className="w-4 h-4 ml-1 inline" />
                  </Button>
                }
              >
                <div className="space-y-3">
                  <div className="rounded-2xl border border-border/50 bg-card/30 p-3.5 text-left">
                    <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-primary/80">
                      Пример, не ваш разбор
                    </p>
                    <p className="text-[13px] leading-relaxed text-foreground/90">
                      Сейчас полезнее не начинать новый крупный разговор, а закрыть один уже начатый вопрос.
                    </p>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-foreground/90">
                      В отношениях день спокойнее, если сначала выслушать, а потом предлагать решение.
                    </p>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-foreground/90">
                      По работе лучше выбрать одну конкретную задачу и довести её до конца до вечера.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <p className="pl-1 text-xs font-medium text-muted-foreground">Что хотите разобрать?</p>
                    <div className="grid grid-cols-1 gap-2">
                      {ONBOARDING_INTENT_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            setIntent(option.id);
                            writeOnboardingIntent(option.id);
                          }}
                          className={cn(
                            'rounded-xl border px-3 py-2.5 text-left text-sm transition-colors',
                            intent === option.id
                              ? 'border-primary/50 bg-primary/10 text-foreground'
                              : 'border-border/60 bg-card/30 text-muted-foreground hover:border-primary/30 hover:text-foreground',
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="px-1 text-[12px] leading-relaxed text-muted-foreground">
                    Дата и город нужны, чтобы построить карту. Время можно не знать.
                    Старт бесплатный: первые ответы списываются из бесплатных запросов.
                    Данные можно удалить позже в профиле.
                  </p>
                </div>
              </OnboardingShell>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="step2"
              className="flex flex-col h-full min-h-0"
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.35, ease: 'easeInOut' }}
            >
              <OnboardingShell
                step={2}
                icon={<Calendar className="h-5 w-5" />}
                title="Когда вы родились?"
                subtitle="Точные данные нужны для расчёта натальной карты."
                onLogin={() => openAuthModal('login')}
                footer={
                  <div className="space-y-2.5 w-full max-w-md mx-auto">
                    <button type="button" onClick={handleBack} className={backLinkClass}>
                      ← Назад
                    </button>
                    <Button
                      className={cn('w-full', ctaButtonClass)}
                      onClick={handleNext}
                      disabled={!canProceedStep2}
                    >
                      Далее <ArrowRight className="w-4 h-4 ml-1 inline" />
                    </Button>
                  </div>
                }
              >
                <div className="space-y-3 rounded-2xl border border-border/50 bg-card/30 p-3.5 relative z-10">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground pl-1 flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-primary" />
                      Дата рождения
                    </label>
                    <DateInput
                      value={formData.birthDate || ''}
                      onChange={(date) => setFormData({ ...formData, birthDate: date })}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground pl-1 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      Время рождения
                    </label>
                    <input
                      type="time"
                      value={birthTimeUnknown ? '12:00' : (formData.birthTime || '')}
                      onChange={(e) => {
                        setBirthTimeUnknown(false);
                        setFormData({ ...formData, birthTime: e.target.value });
                      }}
                      disabled={birthTimeUnknown}
                      onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                      className="w-full bg-card/50 backdrop-blur-sm border border-border rounded-xl text-base text-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all duration-300 px-4 py-3 disabled:opacity-60"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-background/20 px-3 py-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={birthTimeUnknown}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setBirthTimeUnknown(checked);
                        setFormData({
                          ...formData,
                          birthTime: checked ? '12:00' : '',
                        });
                      }}
                      className="mt-0.5 shrink-0"
                    />
                    <span className="text-xs text-muted-foreground leading-relaxed">
                      Я не знаю точное время рождения.
                      <br />
                      Используем 12:00 по умолчанию. Ответы будут менее конкретными.
                    </span>
                  </label>
                </div>
              </OnboardingShell>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="step3"
              className="flex flex-col h-full min-h-0"
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.35, ease: 'easeInOut' }}
            >
              <OnboardingShell
                step={3}
                icon={<MapPin className="h-5 w-5" />}
                title="Где вы родились?"
                subtitle="Введите название города и выберите его из списка."
                onLogin={() => openAuthModal('login')}
                footer={
                  <div className="space-y-2.5 w-full max-w-md mx-auto">
                    {errorMsg && (
                      <p className="text-red-400 text-sm text-center bg-red-500/10 rounded-xl px-3 py-2">
                        {errorMsg}
                      </p>
                    )}
                    <button type="button" onClick={handleBack} className={backLinkClass}>
                      ← Назад
                    </button>
                    <label className="flex items-start gap-2 text-left text-[11px] leading-snug text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={acceptLegal}
                        onChange={(e) => setAcceptLegal(e.target.checked)}
                      />
                      <ConsentCheckboxText />
                    </label>
                    <Button
                      className={cn('w-full', ctaButtonClass)}
                      onClick={handleComplete}
                      disabled={!canBuildChart || !acceptLegal || upsertMutation.isPending}
                      isLoading={upsertMutation.isPending}
                    >
                      <span className="inline-flex items-center justify-center gap-1.5">
                        Построить карту
                        <Sparkles className="w-4 h-4" />
                      </span>
                    </Button>
                  </div>
                }
              >
                <div className="space-y-2 rounded-2xl border border-border/50 bg-card/30 p-3.5">
                  <label className="text-xs font-medium text-muted-foreground pl-1 flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-primary" />
                    Город рождения
                  </label>
                  <CityAutocomplete
                    value={formData.birthPlace || ''}
                    placeholder="Начните вводить город…"
                    onChange={(city, lat, lng) => {
                      setCityError(null);
                      setIsCitySelected(
                        typeof lat === 'number' &&
                          typeof lng === 'number' &&
                          Number.isFinite(lat) &&
                          Number.isFinite(lng),
                      );
                      setFormData({
                        ...formData,
                        birthPlace: city,
                        birthLat: lat,
                        birthLng: lng,
                      });
                    }}
                    onDraftChange={(draft) => {
                      setCityDraft(draft);
                      // После любого изменения текста запретим построение, пока
                      // пользователь снова не выберет значение из списка.
                      setIsCitySelected(false);
                    }}
                    onFocusInput={(el) => scrollFocusedFieldIntoView(el)}
                  />
                  {cityError && <p className="text-red-400 text-xs pl-1">{cityError}</p>}
                  {cityDraft.trim() && !canBuildChart && (
                    <p className="text-amber-400/90 text-xs pl-1">
                      Выберите город из выпадающего списка
                    </p>
                  )}
                </div>
              </OnboardingShell>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );

  return createPortal(screen, document.body);
}
