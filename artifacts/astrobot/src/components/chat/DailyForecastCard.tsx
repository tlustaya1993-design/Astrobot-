import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEdition } from '@/hooks/use-edition';

interface Props {
  onAskQuestion?: (question: string) => void;
  /** First screen after onboarding: show the already fetched forecast opened. */
  defaultExpanded?: boolean;
  /** After onboarding, keep a short error and retry instead of hiding the card. */
  showErrorState?: boolean;
  /** First screen already has starter prompts under the composer. */
  showFollowUps?: boolean;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('ru-RU', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  });
}

export default function DailyForecastCard({
  onAskQuestion,
  defaultExpanded = false,
  showErrorState = false,
  showFollowUps = true,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { data, isFetching, isError, isFetched, refetch: loadForecast } = useEdition(expanded);
  const forecastText = data?.text?.trim() ?? '';

  // The compact chat entry shouldn't generate an unread issue.
  if (!expanded && !forecastText) {
    return <button className="mb-2 w-full rounded-xl border border-primary/20 p-2 text-xs text-primary"
      onClick={() => setExpanded(true)}>Прогноз на сегодня · Развернуть</button>;
  }

  // A disabled query is idle before the request starts. Do not treat that gap as a failure,
  // and do not replace an already loaded forecast with the retry state.
  if (!forecastText) {
    if (isFetching || !isError || !isFetched) {
      return (
        <div className="mx-auto mb-3 w-full max-w-md rounded-2xl border border-primary/20 px-3.5 py-3 text-[13px] text-muted-foreground">
          Готовлю прогноз…
        </div>
      );
    }
    if (!showErrorState && !expanded) return null;
    return (
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
        className="mx-auto w-full max-w-md mb-3"
      >
        <div className="rounded-2xl border border-primary/20 bg-gradient-to-br from-card via-card/95 to-secondary/30 shadow-[0_0_20px_rgba(212,175,55,0.07)] px-3.5 py-2.5 space-y-2">
          <p className="text-[11px] text-primary/70 font-medium tracking-wide uppercase leading-none">
            Прогноз на сегодня
          </p>
          <p className="text-[13px] text-muted-foreground leading-relaxed">
            Прогноз сейчас не загрузился. Можно сразу задать вопрос ниже.
          </p>
          <button
            type="button"
            onClick={() => loadForecast()}
            className="text-xs px-3 py-1.5 rounded-full bg-primary/10 border border-primary/20 text-primary/80 hover:bg-primary/20 hover:text-primary transition-colors"
          >
            Повторить
          </button>
        </div>
      </motion.div>
    );
  }

  // Strip leading markdown headings (# Title) and trim
  const cleanText = forecastText.replace(/^#+\s+[^\n]*\n?/, '').trim();

  const sentences = cleanText
    ? cleanText.split(/(?<=[.!?])\s+/).filter(Boolean)
    : [];

  return (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className="mx-auto w-full max-w-md mb-3"
    >
      <div className="rounded-2xl border border-primary/20 bg-gradient-to-br from-card via-card/95 to-secondary/30 shadow-[0_0_20px_rgba(212,175,55,0.07)] overflow-hidden">
        {/* Header */}
        <button
          onClick={() => setExpanded(!expanded)}
          className="w-full flex items-center justify-between px-3.5 py-2 hover:bg-white/[0.03] transition-colors"
        >
          <div className="flex items-center gap-2">
            <span className="text-base leading-none">
              {isFetching && !forecastText ? '🌙' : (data?.moonPhase?.emoji ?? '✨')}
            </span>
            <div className="text-left">
              <p className="text-[11px] text-primary/70 font-medium tracking-wide uppercase leading-none mb-0.5">
                Прогноз на сегодня
              </p>
              {data && (
                <p className="text-[11px] text-muted-foreground leading-none">
                  {data.moonPhase?.name && `${data.moonPhase.name} · `}{formatDate(data.date)}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground/70">
            <span className="text-[11px]">
              {expanded ? 'Скрыть' : 'Развернуть'}
            </span>
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {/* Expanded content */}
        <AnimatePresence>
          {expanded && sentences.length > 0 && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="overflow-hidden"
            >
              <div className="px-3.5 pb-2.5 space-y-1.5 border-t border-white/5 pt-2.5">
                {sentences.map((s, i) => (
                  <p key={i} className="text-[13px] text-foreground/85 leading-snug">
                    {s}
                  </p>
                ))}
                {data?.basis?.length ? (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer text-primary">Почему так?</summary>
                    {data.basis.map(line => <p key={line}>{line}</p>)}
                  </details>
                ) : null}

                {/* Quick follow-up prompts */}
                {onAskQuestion && showFollowUps && (
                  <div className="flex flex-wrap gap-1.5 pt-1.5">
                    {[
                      "Расскажи подробнее о сегодняшней энергии",
                      "Что мне стоит сделать сегодня?",
                      "Какие транзиты активны сейчас?",
                    ].map((q, i) => (
                      <button
                        key={i}
                        onClick={() => { onAskQuestion(q); setExpanded(false); }}
                        className="text-[11px] px-2.5 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary/80 hover:bg-primary/20 hover:text-primary transition-colors"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
