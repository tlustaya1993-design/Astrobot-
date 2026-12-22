export type Edition = {
  date: string;
  text: string;
  moonPhase: { name: string; emoji: string };
  basis?: string[];
  week?: string;
  weekBasis?: string[];
  energy?: string;
  rest?: string;
};
export type Mark = { mood?: 'energy' | 'rest'; note?: string };
export type FeedDay = { edition?: Edition; mark?: Mark; chat?: boolean; sky?: string };
export type Days = Record<string, FeedDay>;

export const feedKey = (session: string) => `ab_feed_v1:${session}`;
export const weekQuestion = (day: string) =>
  `Разбери мою неделю с ${day} по дням: что важно для работы и отношений? Приведи понятные примеры без обещаний конкретных событий.`;

export function weekReviewKey(session: string, text: string) {
  const date = text.match(/^Разбери мою неделю с (\d{4}-\d\d-\d\d) /)?.[1];
  return date && text === weekQuestion(date) ? `${feedKey(session)}:week:${date}` : null;
}

export const utcDate = (date = new Date()) => date.toISOString().slice(0, 10);
export const dayTitle = (day: string) => new Date(day).toLocaleDateString('ru-RU', {
  weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC',
});

export function monthStats(days: Days, month: string) {
  const included = Object.keys(days).filter(day => day.startsWith(`${month}-`));
  const marked = included.filter(day => days[day].mark?.mood || days[day].mark?.note?.trim());
  const [year, number] = month.split('-').map(Number);
  return {
    days: new Date(Date.UTC(year, number, 0)).getUTCDate(),
    marked: marked.length,
    chat: included.filter(day => days[day].chat).length,
    energy: marked.filter(day => days[day].mark?.mood === 'energy').length,
    rest: marked.filter(day => days[day].mark?.mood === 'rest').length,
  };
}

export function matchingDates(days: Days, search: string, date: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/ё/g, 'е').trim();
  return Object.keys(days).sort().reverse().filter(key => {
    if (date && key !== date) return false;
    const { edition, mark, chat, sky } = days[key];
    if (!edition && !mark && !chat && !sky) return false;
    const words = [dayTitle(key), key, edition?.text, edition?.week, mark?.note, sky,
      ...(edition?.basis ?? []), ...(edition?.weekBasis ?? []), chat && 'Чат',
      mark?.mood === 'energy' ? 'Всё хорошо' : mark?.mood === 'rest' ? 'Устала' : '',
      mark?.mood && edition?.[mark.mood]];
    return normalize(words.filter(Boolean).join(' ')).includes(normalize(search));
  });
}

export function readDays(key: string): Days {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).filter(([day, item]) =>
      /^\d{4}-\d\d-\d\d$/.test(day) && !!item && typeof item === 'object')) as Days;
  } catch { return {}; }
}

export function clearFeed(key: string) {
  localStorage.removeItem(key);
  const prefix = `${key}:`;
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const item = localStorage.key(i);
    if (item?.startsWith(prefix)) localStorage.removeItem(item);
  }
}

// Chat dates are derived from messages, never written as analytics events.
export function writeDay(key: string, date: string, update: FeedDay) {
  const days = readDays(key);
  days[date] = { ...days[date], ...update };
  if (!days[date].mark && !days[date].edition) delete days[date];
  localStorage.setItem(key, JSON.stringify(days));
}
