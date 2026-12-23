import React from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type QuickPromptItem = {
  label: string;
  prompt: string;
};

interface Props {
  prompts: QuickPromptItem[];
  onSelect: (prompt: string) => void;
  reduceMotion?: boolean;
  /** Пустой личный экран: вытянутые чипы в одну строку со скроллом */
  variant?: 'starter' | 'default';
}

export default function ChatQuickPromptSlider({
  prompts,
  onSelect,
  reduceMotion,
  variant = 'default',
}: Props) {
  const track = React.useRef<HTMLDivElement>(null);
  if (prompts.length === 0) return null;

  function move(step: number) {
    const el = track.current;
    if (!el || !el.clientWidth) return;
    const index = Math.round(el.scrollLeft / el.clientWidth);
    const next = (index + step + prompts.length) % prompts.length;
    el.scrollTo({ left: next * el.clientWidth, behavior: reduceMotion ? 'instant' : 'smooth' });
  }

  const isStarter = variant === 'starter';

  return (
    <div className="mb-1 flex items-center px-4 sm:px-0">
      <button type="button" className="shrink-0 py-2 pr-2 text-primary sm:hidden" aria-label="Предыдущий вопрос" onClick={() => move(-1)}>
        <ChevronLeft size={24} />
      </button>
      <div
        ref={track}
        className={`chat-quick-prompts flex min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto scrollbar-none sm:gap-2 sm:px-4 sm:snap-none ${
          isStarter ? 'chat-quick-prompts--starter flex-nowrap' : ''
        }`}
      >
        {prompts.map((item) => (
          <motion.button
            key={item.label}
            type="button"
            onClick={() => onSelect(item.prompt)}
            whileTap={reduceMotion ? undefined : { scale: 0.97 }}
            className={`chat-quick-prompt-chip inline-flex shrink-0 items-center ${
              isStarter ? 'chat-quick-prompt-chip--starter' : ''
            }`}
          >
            {item.label}
          </motion.button>
        ))}
      </div>
      <button type="button" className="shrink-0 py-2 pl-2 text-primary sm:hidden" aria-label="Следующий вопрос" onClick={() => move(1)}>
        <ChevronRight size={24} />
      </button>
    </div>
  );
}
