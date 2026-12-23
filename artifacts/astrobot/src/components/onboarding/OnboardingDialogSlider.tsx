import React, { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  type CarouselApi,
} from '@/components/ui/carousel';
import { cn } from '@/lib/utils';

const SLIDES = [
  {
    id: 'relationships',
    category: 'Отношения',
    src: '/images/onboarding/dialog-relationships.png',
    alt: 'Диалог AstroBot про отношения',
    recommendations: [
      'Да, расскажи подробнее',
      'Что делать с этим напряжением между нами?',
      'Что в нашей связи сейчас самое чувствительное?',
    ],
  },
  {
    id: 'career',
    category: 'Карьера',
    src: '/images/onboarding/dialog-work.png',
    alt: 'Диалог AstroBot про карьеру',
    recommendations: [
      'Какой шаг сейчас для меня разумнее по карте?',
      'Что этот период значит для меня сейчас?',
      'Разбери глубже самую сильную линию из ответа',
    ],
  },
  {
    id: 'state',
    category: 'Состояние',
    src: '/images/onboarding/dialog-personal.png',
    alt: 'Диалог AstroBot про состояние',
    recommendations: [
      'Что этот период значит для меня сейчас?',
      'Разбери глубже самую сильную линию из ответа',
      'Как этот внутренний сдвиг отразится в делах и отношениях?',
    ],
  },
] as const;

export function OnboardingDialogSlider({
  onSlideChange,
}: {
  onSlideChange?: (id: (typeof SLIDES)[number]['id']) => void;
}) {
  const [api, setApi] = useState<CarouselApi>();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const slide = SLIDES[index] ?? SLIDES[0];

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!api) return;
    const onSelect = () => {
      const next = api.selectedScrollSnap();
      setIndex(next);
      onSlideChange?.(SLIDES[next]?.id ?? SLIDES[0].id);
    };
    onSelect();
    api.on('select', onSelect);
    return () => {
      api.off('select', onSelect);
    };
  }, [api, onSlideChange]);

  useEffect(() => {
    if (!api || paused || previewOpen || reduceMotion) return;
    const id = window.setInterval(() => {
      api.scrollNext();
    }, 4200);
    return () => window.clearInterval(id);
  }, [api, paused, previewOpen, reduceMotion]);

  return (
    <div
      className="onboarding-dialog-slider"
      onPointerDown={() => setPaused(true)}
      onPointerUp={() => setPaused(false)}
      onPointerCancel={() => setPaused(false)}
      onPointerLeave={() => setPaused(false)}
    >
      <div className="onboarding-dialog-cats" role="tablist" aria-label="Темы диалогов">
        {SLIDES.map((item, i) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={i === index}
            className={cn('onboarding-dialog-cat', i === index && 'is-active')}
            onClick={() => api?.scrollTo(i)}
          >
            {item.category}
          </button>
        ))}
      </div>

      <div className="onboarding-dialog-preview">
        <Carousel
          setApi={setApi}
          opts={{ loop: true, align: 'center', skipSnaps: false }}
          className="w-full"
        >
          <CarouselContent className="onboarding-dialog-slider-track ml-0">
            {SLIDES.map((item) => (
              <CarouselItem key={item.id} className="onboarding-dialog-slider-item basis-full pl-0">
                <Dialog.Root onOpenChange={(open) => {
                  setPreviewOpen(open);
                  setZoomed(false);
                }}>
                  <Dialog.Trigger
                    type="button"
                    tabIndex={item === slide ? 0 : -1}
                    className="relative mx-auto block max-w-full cursor-zoom-in rounded-2xl"
                    aria-label={`Увеличить: ${item.alt}`}
                  >
                    <img src={item.src} alt={item.alt} className="onboarding-dialog-shot" draggable={false} />
                    <span className="absolute bottom-1 right-1 rounded-full bg-background/90 p-2 text-primary">
                      <ZoomIn size={18} />
                    </span>
                  </Dialog.Trigger>
                  <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 z-[250] bg-black/90" />
                    <Dialog.Content
                      aria-describedby={undefined}
                      className="fixed inset-x-0 top-0 z-[251] mx-auto flex h-[100dvh] max-w-xl flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <div className="flex items-center px-3 py-1">
                        <Dialog.Title className="flex-1 font-semibold">{item.category}</Dialog.Title>
                        <button type="button" className="grid size-11 place-items-center text-primary"
                          aria-label={zoomed ? 'Уменьшить' : 'Увеличить вдвое'}
                          onClick={() => setZoomed(!zoomed)}>
                          {zoomed ? <ZoomOut /> : <ZoomIn />}
                        </button>
                        <Dialog.Close className="grid size-11 place-items-center" aria-label="Закрыть">
                          <X />
                        </Dialog.Close>
                      </div>
                      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                        <img src={item.src} alt={item.alt} draggable={false}
                          className={cn('h-auto max-w-none', zoomed ? 'w-[200%]' : 'w-full')} />
                      </div>
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>
              </CarouselItem>
            ))}
          </CarouselContent>
        </Carousel>

        <div className="onboarding-recs">
          <p className="onboarding-recs-label">AstroBot предлагает продолжить</p>
          <div className="onboarding-recs-list">
            {slide.recommendations.map((label) => (
              <div key={label} className="onboarding-rec-chip">
                {label}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
