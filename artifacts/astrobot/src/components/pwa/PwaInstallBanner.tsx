import React, { useCallback, useEffect, useImperativeHandle, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { isTestMode } from '@/lib/session';
import { isStandalone, detectPwaDevice, type PwaDevice } from '@/lib/pwa-detect';
import {
  PWA_FIRST_AI_SUCCESS_EVENT,
  PWA_HELP_OPEN_EVENT,
  consumePwaHelpRequest,
  setPwaHelpOpen,
  shouldShowPwaPrompt,
  recordTutorialShown,
  recordTutorialDismissed,
} from '@/lib/pwa-hints';
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export type PwaInstallBannerHandle = {
  /** @deprecated Prompt opens via first-AI-success event; kept for compatibility. */
  check: () => void;
};

type Platform = 'ios' | 'android' | 'desktop';

const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'ios', label: 'iPhone' },
  { id: 'android', label: 'Android' },
  { id: 'desktop', label: 'Компьютер' },
];

function platformFromDevice(device: PwaDevice): Platform {
  if (device === 'ios-safari' || device === 'ios-other') return 'ios';
  if (device === 'desktop') return 'desktop';
  return 'android';
}

function guideFor(platform: Platform, device: PwaDevice): { note?: string; steps: string[] } {
  if (platform === 'ios') {
    const notSafari = device === 'ios-other';
    return {
      note: notSafari
        ? 'Ты сейчас не в Safari. На айфоне на экран меня ставит только он: открой Safari, зайди сюда ещё раз и сделай так.'
        : device.startsWith('ios')
          ? undefined
          : 'На айфоне это в Safari. В Chrome и Яндексе такого пункта нет.',
      steps: [
        'Внизу экрана нажми квадратик со стрелкой вверх. Это «Поделиться».',
        'Пролистай меню вниз и нажми «На экран „Домой“».',
        'Справа вверху нажми «Добавить». Моя иконка появится среди приложений.',
      ],
    };
  }

  if (platform === 'android') {
    if (device === 'android-yandex') {
      return {
        steps: [
          'Нажми меню Яндекс Браузера: три полоски или три точки.',
          'Найди «Добавить на главный экран» или «Добавить ярлык».',
          'Подтверди. Я появлюсь на экране отдельной иконкой.',
        ],
      };
    }
    return {
      note: device.startsWith('android')
        ? undefined
        : 'Если ты в Яндекс Браузере, пункт может называться «Добавить ярлык».',
      steps: [
        'Справа вверху нажми три точки.',
        'Выбери «Добавить на главный экран» или «Установить приложение».',
        'Нажми «Добавить». Я появлюсь на экране отдельной иконкой.',
      ],
    };
  }

  return {
    steps: [
      'В Chrome нажми три точки справа вверху.',
      'Открой «Сохранить и поделиться», затем «Создать ярлык». Если видишь «Установить AstroBot» — нажми его.',
      'Оставь «Открыть в отдельном окне» и нажми «Создать». Ярлык ляжет на рабочий стол.',
    ],
  };
}

type Props = {
  handle?: React.Ref<PwaInstallBannerHandle>;
  /** When true, do not auto-open (welcome screen, chat onboarding, tutorial, etc.). */
  blocked?: boolean;
};

export default function PwaInstallBanner({ handle, blocked = false }: Props) {
  const [open, setOpen] = useState(false);
  const device = detectPwaDevice();
  const [platform, setPlatform] = useState<Platform>(() => platformFromDevice(device));

  useEffect(() => {
    setPwaHelpOpen(open);
    return () => setPwaHelpOpen(false);
  }, [open]);

  const tryShow = useCallback(() => {
    if (blocked || isStandalone() || isTestMode()) return;
    if (!shouldShowPwaPrompt()) return;
    recordTutorialShown();
    setPlatform(platformFromDevice(detectPwaDevice()));
    setOpen(true);
  }, [blocked]);

  const openManual = useCallback(() => {
    consumePwaHelpRequest();
    setPlatform(platformFromDevice(detectPwaDevice()));
    setOpen(true);
  }, []);

  useImperativeHandle(handle, () => ({ check: tryShow }), [tryShow]);

  useEffect(() => {
    const onFirstSuccess = () => {
      window.setTimeout(() => tryShow(), 400);
    };
    window.addEventListener(PWA_FIRST_AI_SUCCESS_EVENT, onFirstSuccess);
    return () => window.removeEventListener(PWA_FIRST_AI_SUCCESS_EVENT, onFirstSuccess);
  }, [tryShow]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('pwa-help') === '1' || consumePwaHelpRequest()) {
      setPlatform(platformFromDevice(detectPwaDevice()));
      setOpen(true);
    }
    window.addEventListener(PWA_HELP_OPEN_EVENT, openManual);
    return () => window.removeEventListener(PWA_HELP_OPEN_EVENT, openManual);
  }, [openManual]);

  const dismiss = useCallback(() => {
    recordTutorialDismissed();
    setOpen(false);
  }, []);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) dismiss();
    },
    [dismiss],
  );

  if (!open) return null;

  const guide = guideFor(platform, device);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPortal>
        <DialogOverlay className="z-[380] bg-black/65 backdrop-blur-sm" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-[50%] top-[50%] z-[381] w-[calc(100%-2rem)] max-w-md max-h-[min(90dvh,var(--vvh,100dvh))]',
            'translate-x-[-50%] translate-y-[-50%] overflow-y-auto overscroll-contain',
            'rounded-2xl border border-primary/20 bg-card p-0 shadow-2xl',
            'duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
          )}
          onOpenAutoFocus={e => e.preventDefault()}
        >
          <button
            type="button"
            onClick={dismiss}
            aria-label="Закрыть"
            className="absolute right-3 top-3 z-10 rounded-full p-1.5 text-muted-foreground hover:bg-white/10 hover:text-foreground transition touch-manipulation"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="relative px-4 pt-5 pb-4">
            <div className="flex gap-3 items-start pr-8">
              <div className="flex-1 min-w-0">
                <DialogTitle className="font-display text-lg font-bold leading-snug text-foreground text-left">
                  Поставь меня
                  <br />
                  <span className="text-primary">на экран</span>
                </DialogTitle>
                <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                  Смотри. Тогда я открываюсь сразу, как приложение: без вкладок и адресной строки.
                  Сейчас скажу, куда нажать. Это на минуту.
                </p>
              </div>
              <img
                src={`${import.meta.env.BASE_URL}images/pwa-prompt-bot.png`}
                alt=""
                role="presentation"
                width={88}
                height={88}
                className="shrink-0 w-[5.5rem] h-[5.5rem] object-contain object-center -mt-1"
                draggable={false}
              />
            </div>

            <div className="mt-4 flex gap-1.5 rounded-xl bg-background/50 p-1">
              {PLATFORMS.map(item => {
                const active = platform === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPlatform(item.id)}
                    className={cn(
                      'flex-1 rounded-lg py-1.5 text-xs font-medium transition touch-manipulation',
                      active
                        ? 'bg-primary/15 text-primary'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {guide.note ? (
              <p className="mt-3 text-[13px] leading-relaxed text-foreground/90">{guide.note}</p>
            ) : null}

            <ol className="mt-3 space-y-2.5">
              {guide.steps.map((text, i) => (
                <li key={text} className="flex gap-2.5 text-[13px] leading-snug text-foreground/90">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">
                    {i + 1}
                  </span>
                  <span>{text}</span>
                </li>
              ))}
            </ol>

            <p className="mt-3 text-[12px] leading-relaxed text-muted-foreground">
              Имя перед добавлением можно поправить, если хочешь. Когда иконка появится, открывай меня с неё.
            </p>

            <button
              type="button"
              onClick={dismiss}
              className="mt-4 w-full rounded-xl bg-gradient-to-r from-[#c9a227] via-[#e8d18c] to-[#f4e4a8] py-3 text-sm font-semibold text-[#1a1508] shadow-sm hover:brightness-105 active:brightness-95 transition touch-manipulation"
            >
              Поняла
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
