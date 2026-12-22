import React, { useEffect, useState } from 'react';
import { BookOpen, CalendarDays, ChevronLeft, Search, Sparkles } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { getAuthHeaders, getSessionId } from '@/lib/session';
import { useEdition } from '@/hooks/use-edition';
import { clearFeed, dayTitle, feedKey, matchingDates, readDays, utcDate, weekQuestion, writeDay, type Days, type Edition, type Mark } from '@/lib/personal-feed';
import type { SavedSituation } from '@/lib/saved-situation';
import { MonthStory } from './MonthStory';
import { CheckIn, SituationCard } from './CheckIn';

type Actions = {
  onChat: () => void;
  onReview: (question: string, key: string) => void;
  onRead: (conversationId: number) => void;
  onSituation: () => void;
  onResolve: () => void;
  saved: SavedSituation | null;
  embedded?: boolean;
};

export function LiveFeed(props: Actions) {
  const session = getSessionId();
  const { day, data, isError, refetch } = useEdition();
  const activity = useQuery<{ chatDates: string[]; calendar: Record<string, string> }>({
    queryKey: ['feed-days', session, day],
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await fetch('/api/openai/feed-days', { headers: getAuthHeaders(), cache: 'no-store' });
      if (!response.ok) throw new Error('No history');
      const dates = await response.json();
      if (!Array.isArray(dates?.chatDates)) throw new Error('No history');
      return dates;
    },
  });
  return <PersonalFeed {...props} key={session} storageKey={feedKey(session)} today={day}
    edition={data} chatDates={activity.data?.chatDates} calendar={activity.data?.calendar}
    error={isError} retry={() => void refetch()} />;
}

type Props = Actions & {
  today: string;
  storageKey?: string;
  edition?: Edition;
  sample?: Days;
  chatDates?: string[];
  calendar?: Record<string, string>;
  error?: boolean;
  retry?: () => void;
  reviews?: Record<string, number>;
};

export const feedPanel = 'rounded-2xl border border-white/10 bg-white/[.035] p-4 space-y-3 text-sm leading-relaxed';
export const feedButton = 'rounded-xl border border-primary/30 px-3 py-2 text-[13px] text-primary transition hover:bg-primary/10';

export function PersonalFeed({ today, storageKey, sample, edition, chatDates, calendar, error, retry, saved,
  onChat, onResolve, onReview, onRead, onSituation, reviews, embedded }: Props) {
  const [history, setHistory] = useState<Days>(() => sample ?? (storageKey ? readDays(storageKey) : {}));
  const [query, setQuery] = useState('');
  const [date, setDate] = useState('');
  const [filter, setFilter] = useState<'all' | 'notes' | 'summary'>('all');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!edition || !storageKey) return;
    setHistory(old => ({ ...old, [edition.date]: { ...old[edition.date], edition } }));
    try { writeDay(storageKey, edition.date, { edition }); } catch { setFailed(true); }
  }, [edition, storageKey]);
  const days = { ...history };
  for (const [day, sky] of Object.entries(calendar ?? {})) {
    if (!days[day]?.edition) days[day] = { ...days[day], sky };
  }
  for (const day of chatDates ?? []) days[day] = { ...days[day], chat: true };
  const month = (date || today).slice(0, 7);
  const dates = matchingDates(days, query, date).filter(d => filter !== 'notes' || days[d].mark);
  const showTop = filter === 'all' && !query && (!date || date === today);
  const showSituation = saved && filter === 'all' &&
    (!date || date === utcDate(new Date(saved.savedAt)) || date === utcDate(new Date(saved.checkAt))) &&
    saved.question.toLowerCase().includes(query.trim().toLowerCase());

  const save = (day: string, mark?: Mark) => {
    if (storageKey) {
      try { writeDay(storageKey, day, { mark }); } catch { setFailed(true); return false; }
    }
    setHistory(old => ({ ...old, [day]: { ...old[day], mark } }));
    return true;
  };
  const review = (day: string) => {
    const key = `week:${day}`;
    let conversation = reviews?.[key];
    if (storageKey) {
      try { conversation = Number(localStorage.getItem(`${storageKey}:${key}`)) || undefined; } catch { /* unavailable */ }
    }
    return conversation
      ? <button className={feedButton} onClick={() => onRead(conversation!)}>Читать сохранённый разбор</button>
      : day === today && <button className={feedButton} onClick={() => onReview(weekQuestion(day), key)}>Подготовить вопрос в чате</button>;
  };
  return (
    <section aria-label="Моя лента" className={`flex min-h-0 flex-1 flex-col text-foreground ${embedded ? 'bg-transparent' : 'bg-background'}`}>
      <header className="mx-auto w-full max-w-xl space-y-3 px-4 pt-3 pb-2">
        {!embedded && (
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 font-display text-xl"><Sparkles className="size-5 text-primary" />Моя лента</h1>
            <button className="flex items-center rounded-full bg-white/5 py-2 pl-2 pr-3 text-sm" onClick={onChat}>
              <ChevronLeft className="size-4" />Чат
            </button>
          </div>
        )}
        {sample && <p className="text-xs text-primary">Пример · 7 дней вымышленного профиля · без списаний</p>}
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-white/5 px-2 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input type="search" aria-label="Поиск по ленте" placeholder="Найти в ленте" className="min-w-0 flex-1 bg-transparent text-sm"
              value={query} onChange={e => { setQuery(e.target.value); if (filter === 'summary') setFilter('all'); }} />
          </label>
          <label className="relative flex h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-white/5 px-2.5 text-xs text-muted-foreground">
            <CalendarDays className="size-4 text-primary" />
            <span className="max-w-[92px] truncate">{date ? dayTitle(date) : 'Дата'}</span>
            <input aria-label="Дата ленты" type="date" className="absolute inset-0 cursor-pointer opacity-0"
              value={date} max={today} onChange={e => setDate(e.target.value)} />
          </label>
        </div>
        <div className="flex items-center gap-1 text-xs">
          {(['all', 'notes', 'summary'] as const).map((key, i) => (
            <button key={key} aria-pressed={filter === key}
              className={`rounded-full px-3 py-2 ${key === filter ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}
              onClick={() => { setFilter(key); setQuery(''); setDate(''); }}>
              {['Все', 'Дневник', 'Итоги'][i]}
            </button>
          ))}
          {(date || query) && <button className="ml-auto text-primary" onClick={() => { setDate(''); setQuery(''); }}>Сбросить</button>}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe" key={filter}>
        <div className="mx-auto max-w-xl space-y-4 px-4 pt-2 pb-10">
          {failed && <p role="alert" className="text-xs text-primary">Браузер не сохранил изменения. Проверьте свободное место и доступ к хранилищу.</p>}
          {filter === 'summary' ? <MonthStory days={days} month={month} today={today} known={!!sample || !!chatDates}
            onMonth={m => setDate(`${m}-01`)} /> : <>
            {showTop && !days[today]?.edition && (error
              ? <button className={feedButton} onClick={retry}>Не удалось загрузить прогноз · Повторить</button>
              : <p className="text-sm text-muted-foreground">Готовлю выпуск…</p>)}
            {showSituation && saved && <SituationCard key={saved.savedAt} saved={saved} onOpen={onSituation}
              onResolve={onResolve} onNote={note => save(today, { ...days[today]?.mark, note: [days[today]?.mark?.note, note].filter(Boolean).join('\n') })} />}
            {filter === 'notes' && !query && (!date || date === today) && (
              <CheckIn key={today} day={today} value={days[today]?.mark} edition={days[today]?.edition} onSave={save} />
            )}
            {dates.map(day => {
              const { edition: issue, mark, chat, sky } = days[day];
              const current = day === today;
              if (current && filter === 'notes' && !query) return null;
              return (
                <article key={day} className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <CalendarDays className="size-4" />{current ? 'Сегодня · ' : ''}{dayTitle(day)} {day.slice(0, 4)}
                    {chat && <span className="ml-auto">Был разговор</span>}
                  </div>
                  {filter === 'all' && sky && (
                    <div className="rounded-2xl border border-white/10 bg-white/[.025] px-4 py-3 text-sm leading-relaxed text-muted-foreground">
                      <p className="mb-1 text-[11px] uppercase tracking-wide text-primary/80">Небо дня</p>
                      <p>{sky}</p>
                      {!issue && !current && <p className="mt-2 text-xs">Личный выпуск появится, если открыть прогноз в этот день.</p>}
                    </div>
                  )}
                  {filter === 'all' && issue && (
                    <div className={`${feedPanel} ${current ? 'border-primary/30 bg-gradient-to-br from-primary/10 to-transparent' : ''}`}>
                      <h2 className="font-display text-lg">{current ? 'Ориентир на сегодня' : 'Прогноз дня'}</h2>
                      <p>{issue.text}</p>
                      <Basis lines={issue.basis} />
                    </div>
                  )}
                  {current ? <CheckIn day={day} value={mark} edition={issue} onSave={save} /> : mark && (
                    <div className={`${feedPanel} break-words`}>
                      <p className="flex items-center gap-2 text-primary"><BookOpen className="size-4" />
                        {mark.mood === 'energy' ? 'Всё хорошо' : mark.mood === 'rest' ? 'Устала' : 'Запись дня'}
                      </p>
                      <p className="whitespace-pre-wrap">{mark.note}</p>
                      {mark.mood && issue?.[mark.mood] && <p>{issue[mark.mood]}</p>}
                      <button className="text-xs text-muted-foreground" onClick={() => save(day)}>Удалить запись</button>
                    </div>
                  )}
                  {filter === 'all' && issue?.week && (
                    <div className={feedPanel}>
                      <h2 className="font-display text-base text-primary">Ближайшие семь дней</h2>
                      <p>{issue.week}</p>
                      <Basis lines={issue.weekBasis} />
                      {review(day)}
                    </div>
                  )}
                </article>
              );
            })}
            {!dates.length && !showSituation && (date || query) && <p className="text-sm text-muted-foreground">По этим условиям ничего не найдено.</p>}
            {showTop && <button onClick={() => setFilter('summary')} className={`${feedButton} w-full`}>Итоги месяца и история года</button>}
          </>}
          {!sample && storageKey && (
            <button className="text-xs text-muted-foreground underline" onClick={() => {
              if (!window.confirm('Удалить выпуски и записи дневника с этого устройства? Переписка в чате останется.')) return;
              try {
                clearFeed(storageKey);
                setHistory({});
              } catch { setFailed(true); }
            }}>Удалить дневник с этого устройства</button>
          )}
          {!sample && <p className="text-xs leading-relaxed text-muted-foreground">Личный выпуск сохраняется в этом браузере в тот день, когда открыт прогноз. За прошлые дни без выпуска остаётся общее небо. Дневник и даты считаются по UTC.</p>}
        </div>
      </div>
    </section>
  );
}

function Basis({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null;
  return <details className="text-xs leading-relaxed text-muted-foreground">
    <summary className="cursor-pointer text-primary">Почему так?</summary>
    <p className="my-2">Это интерпретация, не обещание событий. Основания в карте:</p>
    {lines.map(line => <p key={line}>{line}</p>)}
  </details>;
}
