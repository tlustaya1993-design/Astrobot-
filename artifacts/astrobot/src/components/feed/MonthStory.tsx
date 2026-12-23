import React from 'react';
import { monthStats, type Days } from '@/lib/personal-feed';

function monthName(month: string) {
  return new Date(`${month}-01`).toLocaleDateString('ru-RU', { month: 'long', timeZone: 'UTC' });
}

// Export only aggregate counts and calendar artwork; no dates of individual
// marks, moods, profile fields or diary content are included in the file.
function postcard(month: string, marked: number, total: number) {
  const stars = Array.from({ length: total }, (_, i) =>
    `<circle cx="${56 + (i % 11) * 32}" cy="${180 + Math.floor(i / 11) * 28}" r="${i < marked ? 5 : 3}" fill="${i < marked ? '#f8d79e' : '#76668d'}"/>`).join('');
  const title = monthName(month);
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 432 302" width="864" height="604">
    <defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#443264"/><stop offset="1" stop-color="#19122c"/></linearGradient></defs>
    <rect width="432" height="302" fill="url(#sky)"/>
    <g fill="none" stroke="#f8d79e" opacity=".25"><circle cx="370" cy="40" r="72"/><circle cx="370" cy="40" r="95"/></g>
    <path fill="#ffe3b1" d="M360 33l4 15 15 4-15 4-4 15-4-15-15-4 15-4z"/>
    <g font-family="sans-serif" fill="#f9eedd"><text x="48" y="46" font-size="14" letter-spacing="3">АСТРОБОТ · ${month.slice(0,4)}</text>
    <text x="46" y="100" font-size="38" font-family="serif">${title[0].toUpperCase() + title.slice(1)}</text>
    <text x="48" y="137" font-size="18">Дней с записями: ${marked} из ${total}</text>
    ${stars}<text x="48" y="278" font-size="14">Мой год складывается из моментов</text></g></svg>`)}`;
}

export function MonthStory({ days, month, today, known, onMonth }: {
  days: Days; month: string; today: string; known: boolean; onMonth: (month: string) => void;
}) {
  const stats = monthStats(days, month);
  const image = postcard(month, stats.marked, stats.days);
  const year = month.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const counts = months.map(m => monthStats(days, m));
  return (
    <section className="space-y-4 text-sm leading-relaxed">
      <h2 className="font-display text-lg">Итоги месяца · {monthName(month)} {year}</h2>
      <img className="w-full rounded-2xl" alt={`Дней с записями: ${stats.marked} из ${stats.days}`} src={image} />
      <a download={`astrobot-${month}.svg`} className="inline-block text-primary" href={image}>Сохранить открытку без личных записей</a>
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl bg-white/5 p-3"><strong className="block text-xl">{stats.marked}</strong>Дней в дневнике</div>
        <div className="rounded-xl bg-white/5 p-3"><strong className="block text-xl">{known ? stats.chat : '—'}</strong>Дней с вопросами</div>
      </div>
      {!known && <p>Данные чата недоступны. Это не означает, что разговоров не было.</p>}
      {stats.marked > 0 && <p>Отметок «Всё хорошо»: {stats.energy}. Отметок «Устала»: {stats.rest}.</p>}
      <p>{stats.marked === 0 ? 'В этом месяце пока нет записей на этом устройстве.' :
        stats.marked < stats.days ? 'В итог вошли только отмеченные дни. О других днях делать выводы нельзя.' :
          'В этом браузере есть записи за каждый день месяца.'}</p>
      <h3 className="font-display text-base">История {year} года</h3>
      <p>Дней с записями: {counts.reduce((sum, s) => sum + s.marked, 0)}{known && ` · с вопросами: ${counts.reduce((sum, s) => sum + s.chat, 0)}`}</p>
      <div className="grid grid-cols-3 gap-2">
        {months.map((m, i) => (
          <button key={m} onClick={() => onMonth(m)} aria-pressed={m === month} disabled={m > today.slice(0, 7)}
            className="rounded-xl border border-white/10 py-2 text-xs aria-pressed:border-primary disabled:opacity-50">
            {monthName(m)}<span className="block text-muted-foreground">{m > today.slice(0, 7) ? '—' : `${counts[i].marked} из ${counts[i].days}`}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
