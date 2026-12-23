import { calcEphemeris, type EphemerisData } from "./astrology.js";

const SIGN_IN: Record<string, string> = {
  "Овен": "Овне", "Телец": "Тельце", "Близнецы": "Близнецах", "Рак": "Раке",
  "Лев": "Льве", "Дева": "Деве", "Весы": "Весах", "Скорпион": "Скорпионе",
  "Стрелец": "Стрельце", "Козерог": "Козероге", "Водолей": "Водолее", "Рыбы": "Рыбах",
};

const PHASE_HINT: Record<string, string> = {
  "Новолуние": "Можно начать тихо, без большого объявления.",
  "Растущий серп": "Маленький шаг уже считается началом.",
  "Первая четверть": "Пора выбрать, что делать дальше, а что отложить.",
  "Растущая Луна": "Удобно доводить то, что уже начато.",
  "Полнолуние": "Видно, что созрело и что больше не держится.",
  "Убывающая Луна": "Лучше завершать дела и отпускать лишнее.",
  "Последняя четверть": "Хороший день для честного итога.",
  "Убывающий серп": "Можно снизить темп и ничего не доказывать.",
};

// Common daily publication, independent of visits and profiles. The same
// calendar can be reconstructed for a missed day without running a model.
let calendar: { today: string; notes: Record<string, string> } | undefined;
export function skyCalendar(today: string) {
  if (calendar?.today === today) return calendar.notes;
  const notes: Record<string, string> = {};
  for (let i = 0; i < 31; i++) {
    const noon = new Date(Date.parse(today) + 43_200_000 - i * 86_400_000);
    const ephem = calcEphemeris(undefined, noon);
    const moonSign = ephem.planets?.find(planet => planet.planet === "Луна")?.sign;
    const signIn = moonSign ? SIGN_IN[moonSign] : "";
    const hint = PHASE_HINT[ephem.moonPhase.name] ?? "Смотри на ритм дня и не торопи его.";
    const voc = ephem.moonPhase.voidOfCourse ? " Луна без курса: новое лучше не запускать." : "";
    notes[noon.toISOString().slice(0, 10)] =
      `${ephem.moonPhase.emoji} ${ephem.moonPhase.name}${signIn ? ` · Луна ${moonSign === "Лев" ? "во" : "в"} ${signIn}` : ""}. ${hint}${voc}`;
  }
  calendar = { today, notes };
  return notes;
}

// Only computed aspects may appear in the evidence drawer. Do not treat
// a noon placeholder as evidence of an exact natal Moon position.
export function signal(ephem: EphemerisData, unknownTime: boolean): string | null {
  const aspect = ephem.transitAspects?.find(a =>
    (!unknownTime || a.natalPlanet !== "Луна") &&
    ["соединение", "трин", "квадрат", "оппозиция", "секстиль"].includes(a.aspect));
  if (!aspect) return null;
  return `${aspect.transitPlanet} в транзите · ${aspect.aspect} · ${aspect.natalPlanet} в натальной карте (орб ${aspect.orb}°)`;
}

export function editionPrompt(date: string, basis: string[], week: string[]) {
  return `Ты — АстроБот. Напиши выпуск на ${date}. Опирайся только на эти расчёты:
${basis.join("\n")}
Следующие семь дней: ${week.join("; ") || "нет выделенных аспектов"}.
Отделяй трактовку от фактов. Не выдумывай биографию, события, аспекты или точное время. Если нет нового сигнала, не придумывай поворот: предложи обычный пример. Не ставь диагнозов, не обещай результат и не требуй продуктивности.
Пиши по-русски, тепло и конкретно, без заголовков, markdown, названий планет и терминов. Дай ровно четыре строки с метками:
ДЕНЬ: 2–3 предложения о жизненной ситуации, понятный пример и небольшой необязательный шаг.
НЕДЕЛЯ: 1–2 предложения, что можно попробовать на неделе, с опорой на расчёты.
СИЛЫ: короткая личная реакция на «Всё хорошо» — какая возможность есть в теме дня и как ею воспользоваться.
ПАУЗА: короткая личная реакция на усталость — что можно упростить или отложить в той же ситуации, без чувства вины.
В последних двух строках учитывай самочувствие важнее прогноза. Не повторяй вступления.`;
}

export function parseEdition(raw: string) {
  const parts: Record<string, string> = {};
  let label = "";
  for (const line of raw.split(/\r?\n/)) {
    const marked = line.match(/^\s*[*_#>\s]*\s*(ДЕНЬ|НЕДЕЛЯ|СИЛЫ|ПАУЗА)\s*[*_]*\s*:\s*[*_]*\s*(.*)$/i);
    if (marked) {
      label = marked[1].toUpperCase();
      parts[label] = marked[2].trim();
    } else if (label && line.trim()) {
      parts[label] = `${parts[label]} ${line.trim()}`.trim();
    }
  }
  const text = parts.ДЕНЬ || (!/НЕДЕЛЯ:|СИЛЫ:|ПАУЗА:/i.test(raw) ? raw.trim() : "");
  if (!text) throw new Error("Empty daily forecast");
  return { text, week: parts.НЕДЕЛЯ, energy: parts.СИЛЫ, rest: parts.ПАУЗА };
}
