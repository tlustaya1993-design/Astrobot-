import React, { useRef, useState } from 'react';
import { BookOpen, ChevronLeft, MessageSquare, Plus, Send, User, Users } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import YearReadingBanner from '@/components/chat/YearReadingBanner';
import YearReadingDecor from '@/components/chat/YearReadingDecor';
import '@/components/chat/year-reading-2027.css';

const READING = [
  'Год начинается спокойнее, чем кажется по первым неделям. Важные решения лучше принимать после того, как картина сложится целиком, а не в день первого импульса.',
  'Весной заметнее становится тема работы и договорённостей. Если что-то давно откладывалось, появится понятный повод вернуться к этому без спешки.',
  'Летом на первый план выходят близкие люди и личный ритм. Полезно оставить в календаре место, которое не занято чужими задачами.',
  'Осенью проще увидеть, что из начатого стоит продолжать. Мелкие правки в это время дают больше, чем резкая смена курса.',
  'К концу года остаётся ощущение собранности: сделанное можно назвать своими словами и опереться на него дальше.',
  'Если захочешь разобрать отдельный месяц, отношения или работу, просто напиши вопрос. Я отвечу по твоей карте и по этому прогнозу.',
];

export default function YearReadingPreview() {
  const [profile, setProfile] = useState<'self' | 'compat'>('self');
  const [panel, setPanel] = useState<'history' | 'feed' | 'profile' | null>(null);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const showReading = () => {
    setPanel(null);
    setProfile('self');
    requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = 0;
    });
  };

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSent((current) => [...current, text]);
    setDraft('');
    requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (node) node.scrollTop = node.scrollHeight;
    });
  };

  return (
    <AppLayout immersive>
      <div className="chat-scene chat-scene--year-2027 min-h-0 min-w-0 flex-1 overflow-x-hidden">
        <YearReadingDecor scrollRef={scrollRef} />
        <header className="sticky top-0 z-40 flex min-h-[44px] items-center gap-2 bg-transparent px-3 py-1.5">
          <button type="button" onClick={showReading} className="p-1.5 -ml-1 rounded-full text-muted-foreground" aria-label="Назад">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex flex-1 items-center justify-center gap-2">
            <div className="h-7 w-7 overflow-hidden rounded-full bg-gradient-to-br from-primary to-accent p-[1px]">
              <img
                src={`${import.meta.env.BASE_URL}images/welcome-astrobot.png`}
                alt="AstroBot"
                className="h-full w-full rounded-full object-cover"
              />
            </div>
            <h2 className="font-display text-sm font-semibold">AstroBot</h2>
          </div>
          <div className="w-10 shrink-0" />
        </header>

        <div className="flex items-center gap-2 overflow-x-auto px-3 py-2" data-tutorial-id="people-panel">
          <button
            type="button"
            onClick={() => setProfile('self')}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border py-1 pl-1 pr-2.5 text-sm font-medium ${
              profile === 'self'
                ? 'border-primary bg-primary/20 text-primary'
                : 'border-white/10 bg-white/[0.06] text-muted-foreground'
            }`}
          >
            <span className="h-8 w-8 overflow-hidden rounded-full border border-primary/30 bg-[#2a1c42]">
              <img src={`${import.meta.env.BASE_URL}images/welcome-astrobot.png`} alt="" className="h-full w-full object-cover" />
            </span>
            <span>Я</span>
          </button>
          <button
            type="button"
            onClick={() => setProfile('compat')}
            className={`chat-compat-chip flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-2.5 pl-1.5 text-sm font-medium ${
              profile === 'compat'
                ? 'border-primary bg-primary/20 text-primary'
                : 'border-violet-400/30 bg-violet-950/25 text-foreground/90'
            }`}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-600/80 text-white">
              <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
            <span className="whitespace-nowrap leading-none">Совместимость</span>
            <Users className="h-4 w-4 shrink-0 text-violet-300/85" strokeWidth={1.75} />
          </button>
        </div>

        <div ref={scrollRef} className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-3">
          <div className="chat-thread flex min-w-0 flex-col">
            <div className="chat-day-rule" role="separator">
              <span>23 декабря</span>
            </div>
            {panel ? (
              <div className="mt-3.5 chat-bubble-bot rounded-[20px] rounded-bl-md px-4 py-3">
                <p>{panel === 'history' ? 'История' : panel === 'feed' ? 'Моя лента' : 'Профиль'}</p>
                <button type="button" onClick={showReading} className="mt-3 rounded-full border border-white/15 px-3 py-2 text-sm">
                  К прогнозу
                </button>
              </div>
            ) : profile === 'self' ? (
              <div className="mt-3.5 flex justify-start">
                <div className="chat-bot-avatar mt-0.5 mr-2.5 shrink-0">
                  <img
                    src={`${import.meta.env.BASE_URL}images/welcome-astrobot.png`}
                    alt="Bot"
                    className="relative z-10 h-full w-full object-cover"
                  />
                </div>
                <div className="flex min-w-0 max-w-[min(100%,36rem)] flex-1 flex-col">
                  <p className="mb-1 px-1 text-[11px] tracking-wide text-primary/70">AstroBot</p>
                  <div className="chat-bubble-bot year-2027-answer min-w-0 w-full rounded-[20px] rounded-bl-md px-4 py-3">
                    <header className="mb-4">
                      <YearReadingBanner />
                      <div className="year-2027-copy">
                        <p>Привет! Меня зовут Астробот, я — твой астрологический подельник 😉</p>
                        <p className="mt-3">Тётя попросила меня посмотреть твой 2027 год. Я посмотрел, вышло круто! Прочитай и задавай мне вопросы.</p>
                        <p className="mt-3">У тебя есть 3 бесплатных запроса, которые ты можешь использовать, чтобы влюбиться в меня. Потому что я в тебя уже! 🥰</p>
                      </div>
                    </header>
                    <div className="year-2027-copy">
                      {READING.map((paragraph) => (
                        <p key={paragraph} className="mt-3">{paragraph}</p>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-3.5 flex justify-start">
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="chat-bubble-bot rounded-[20px] rounded-bl-md px-4 py-3">
                    <p>Профиль совместимости выбран. Вернись к «Я», чтобы снова открыть прогноз на 2027.</p>
                  </div>
                </div>
              </div>
            )}
            {sent.map((text) => (
              <div key={text} className="mt-3.5 flex justify-end">
                <div className="chat-bubble-user rounded-[20px] rounded-br-md px-3.5 py-2.5">
                  <p className="whitespace-pre-wrap">{text}</p>
                </div>
              </div>
            ))}
            <div className="h-4 shrink-0" aria-hidden />
          </div>
        </div>

        <div className="chat-composer-dock shrink-0">
          <div className="mx-auto w-full max-w-[42rem]">
            <div className="px-4 pb-2 pt-0">
              <p className="pb-1 text-center text-[11px] leading-tight text-muted-foreground/70">
                АстроБот может допускать ошибки. Проверяйте важную информацию.
              </p>
              <p className="px-1 pb-1 text-right text-[11px] leading-tight text-muted-foreground">
                Доступно: 3 запроса
              </p>
              <form onSubmit={send} className="relative flex items-end">
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Напиши свой вопрос..."
                  rows={1}
                  className="w-full min-h-[52px] max-h-[min(140px,14dvh)] resize-none overflow-y-auto rounded-3xl border border-white/[0.08] bg-white/[0.04] py-3 pl-4 pr-14 text-base leading-6 outline-none"
                />
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  aria-label="Отправить"
                  className="absolute right-2 bottom-2 rounded-full bg-primary p-2 text-primary-foreground disabled:opacity-50"
                >
                  <Send className="ml-0.5 h-4 w-4" />
                </button>
              </form>
            </div>
          </div>
          <div data-bottom-nav className="flex pb-safe">
            <button type="button" onClick={() => setPanel('history')} className={`flex min-h-[44px] flex-1 flex-col items-center justify-center py-2 ${panel === 'history' ? 'text-primary' : 'text-muted-foreground'}`}>
              <MessageSquare className="h-5 w-5" />
              <span className="mt-0.5 text-[10px] leading-none">История</span>
            </button>
            <button type="button" onClick={() => setPanel('feed')} className={`flex min-h-[44px] flex-1 flex-col items-center justify-center py-2 ${panel === 'feed' ? 'text-primary' : 'text-muted-foreground'}`}>
              <BookOpen className="size-5" />
              <span className="mt-0.5 text-[10px] leading-none">Моя лента</span>
            </button>
            <button type="button" onClick={() => setPanel('profile')} className={`flex min-h-[44px] flex-1 flex-col items-center justify-center py-2 ${panel === 'profile' ? 'text-primary' : 'text-muted-foreground'}`}>
              <User className="h-5 w-5" />
              <span className="mt-0.5 text-[10px] leading-none">Профиль</span>
            </button>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
