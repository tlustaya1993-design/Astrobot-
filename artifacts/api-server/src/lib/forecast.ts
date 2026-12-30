import { birthdayClaim } from "./birthday.js";
import { contextText } from "./chat-context.js";
import { calcSolarReturn, formatSolarReturnForPrompt, type NatalChart } from "./astrology.js";

export type ForecastAnchor = {
  year: number;
  asOf: Date;
  solar?: string;
  chart?: NatalChart;
  start?: string;
  until?: string;
  natalSun?: number;
  snapshotOnly?: boolean;
};
type Profile = {
  birthDate?: string | null;
  birthTime?: string | null;
  birthTimeUnknown?: boolean | null;
  birthLat?: number | null;
  birthLng?: number | null;
};

export class CalculationUnavailable extends Error {
  constructor(
    message = "Не удалось проверить расчёт. Проверьте дату, время и место рождения в выбранном профиле.",
  ) {
    super(message);
  }
}

export function subjectKey(id: number | null) {
  return id === null ? "subject:self" : `subject:contact:${id}`;
}

export function selectSubject(requested: number | null | undefined, bound: number | null) {
  return requested === undefined ? bound : requested;
}

const solar = /соляр(?!н\S*\s+дуг)|солнечн\S*\s+возвращени|solar return/i;
const correction =
  /ошиб|неверн|неправил|не так|пересчит|пересчёт|пересчет|исправ|перепут|не та дата рождения|не мой|не моя/i;
const yearPattern = /(?<!\d)\d{4}(?!\d)/g;
const periodPattern = /(?<!\d)(\d{2}|\d{4})\s*[-–—/]\s*(\d{2}|\d{4})(?!\d)/g;

function expandYear(token: string, relativeTo?: number) {
  if (token.length === 4) return Number(token);
  const short = Number(token);
  if (relativeTo != null) {
    const year = Math.floor(relativeTo / 100) * 100 + short;
    return year < relativeTo ? year + 100 : year;
  }
  return short >= 20 && short <= 40 ? 2000 + short : NaN;
}

function periodYears(text: string) {
  const years: number[] = [];
  for (const match of text.matchAll(periodPattern)) {
    const start = expandYear(match[1]);
    const end = expandYear(match[2], start);
    if (end === start + 1 && start >= 1000 && start <= 9997) years.push(start, end);
  }
  return years;
}

export function solarYearClaim(text: string) {
  if (birthdayClaim(text)) return;
  const match =
    text.match(/(?:мой\s+)?(?:(?<![а-яё])др(?![а-яё])|день\s+рождения).{0,48}?(20\d{2})/i) ??
    text.match(/(20\d{2}).{0,24}?(?:мой\s+)?(?:(?<![а-яё])др(?![а-яё])|день\s+рождения)/i) ??
    text.match(/(?:имею в виду|я про|речь про|нужен)\s+(?:соляр\s+)?(20\d{2})/i);
  return match ? Number(match[1]) : undefined;
}

export function leavesSolarPlace(text: string) {
  return (
    /соляр|натал|транзит|синастри|прогноз/i.test(text) ||
    /текущ|нынешн|следующ/i.test(text) ||
    /(?<![а-яё])др(?![а-яё])|день\s+рождения/i.test(text) ||
    periodYears(text).length > 0 ||
    solarYearClaim(text) != null
  );
}

export function keepsSolarDialogue(text: string, retry = correction.test(text) || !!birthdayClaim(text)) {
  if (retry || solarYearClaim(text) || periodYears(text).length) return true;
  if (/другой город|измени\S*\s+город|сменить город|поменя\S*\s+город|этот период|этом периоде|этом соляре/i.test(text))
    return true;
  const normalized = text.trim().toLowerCase().replace(/ё/g, "е");
  if (/^(?:да|ага|угу|ок|окей|давай|продолжай|дальше|подробнее|расскажи подробнее|почему)[.!?…]*$/i.test(normalized))
    return true;
  if (/^(?:а|и)\s+/i.test(normalized)) return true;
  if (/^(?:почему|зачем|что насчет|расскажи подробнее)\b/i.test(normalized)) return true;
  if (/имел[аи]? в виду|во втором пункте|в первом пункте/i.test(normalized)) return true;
  return normalized.length <= 48 && /подробнее|продолж|дальше|почему ты/i.test(normalized);
}

export function forecastRequest(
  text: string,
  previous: string[] = [],
  active?: { method: string; year?: number },
) {
  const retry = correction.test(text) || !!birthdayClaim(text);
  const explicit = (q: string) =>
    solar.test(q) || /на следующ\S* день рождения/i.test(q)
      ? "solar"
      : /синастри|совместимост/i.test(q)
        ? "synastry"
        : /прогресси/i.test(q)
          ? "progressions"
          : /дирекци|(?:солнечн|солярн)\S*\s+дуг/i.test(q)
            ? "arc"
            : /транзит/i.test(q)
              ? "transits"
              : /натал/i.test(q)
                ? "natal"
                : undefined;
  const yearsIn = (q: string) => {
    const cleaned = q.replace(
      /\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s+\d{4}|\d+\s*(?:рубл\S*|₽)/gi,
      "",
    );
    return [...new Set([...(cleaned.match(yearPattern) ?? []).map(Number), ...periodYears(cleaned)])];
  };
  const prior = [...previous].reverse().find((q) => explicit(q));
  const asked = explicit(text);
  const held = active?.method ?? (prior && explicit(prior));
  const method = asked ?? (held === "solar" && !keepsSolarDialogue(text, retry) ? "natal" : held) ?? "natal";
  const isSolar = method === "solar";
  const years = yearsIn(text);
  const next = /следующ\S* (?:соляр|день рождения|возвращени)|соляр на следующ|ближайш\S* соляр/i.test(text);
  const current = /текущ|нынешн|действующ|этот соляр/i.test(text);
  const calendar =
    /ближайш\S*\s+12\s+месяц|с января по декабрь|календарн\S*\s+(?:\d{4}\s+)?год|в следующем году|на следующий год/i.test(
      text,
    );
  if (
    (!asked && calendar) ||
    (calendar && !solar.test(text)) ||
    (!asked && /прогноз|что меня ждёт/i.test(text) && years.length) ||
    (asked === "transits" && years.length)
  ) {
    throw new CalculationUnavailable(
      "Для прогноза на весь интервал нет проверенного календаря транзитов. Можно запросить соляр с указанием года.",
    );
  }
  const month =
    /(?:в |на )(?:январ|феврал|март|апрел|мае|май|июн|июл|август|сентябр|октябр|ноябр|декабр)|весной|зимой|осенью|летом/i.test(
      text,
    );
  if (month && !isSolar && !asked && /\?|что будет|прогноз|расскажи|разбер/i.test(text))
    throw new CalculationUnavailable(
      "Уточните год и вид разбора. Для помесячного прогноза нет проверенного календаря транзитов.",
    );
  const specifyYear = asked === "solar" || /а (?:на|за) \d{4}|пересчита\S* (?:на|за) \d{4}/i.test(text);
  if (
    isSolar &&
    specifyYear &&
    (years.some((y) => y < 1000 || y > 9997) ||
      years.length > 2 ||
      (years.length === 2 && years[1] !== years[0] + 1))
  )
    throw new CalculationUnavailable("Уточните один год начала соляра.");
  const inherited =
    active?.method === "solar" ? active.year : prior && solar.test(prior) ? yearsIn(prior)[0] : undefined;
  const claimed = solarYearClaim(text);
  const periodStart = years.length === 2 && years[1] === years[0] + 1 ? years[0] : undefined;
  const freshSolar = asked === "solar" && !next && !current && periodStart == null && claimed == null && !(specifyYear && years.length === 1);
  const year = isSolar && !next && !current
    ? ((specifyYear ? years[0] : undefined) ?? periodStart ?? claimed ?? (freshSolar ? undefined : inherited))
    : undefined;
  const optional = /без (?:лунар|точн)|не (?:нужен|надо|нужны)/i.test(text);
  const lunar = !optional && /лунар|лунн\S*\s+возвращени/i.test(text);
  const unavailable =
    !optional &&
    /первичн\S* дирекци|ингресси|(?:даты|период\S*|календарь) ретроград|точн\S* дат\S* (?:аспект|транзит)/i.test(
      text,
    );
  const mixed =
    !!asked &&
    !/первичн\S* дирекци/i.test(text) &&
    (asked !== "transits" || /и транзиты|транзиты и/i.test(text));
  return {
    retry,
    method,
    isSolar,
    year,
    next,
    current,
    lunar: lunar && !mixed,
    unavailable: unavailable && !mixed,
    limited: (mixed && (lunar || unavailable)) || (isSolar && (month || calendar || /помесячн/i.test(text))),
  };
}

function leapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function anniversary(birthDate: string, year: number) {
  const month = birthDate.slice(5, 7);
  const day = birthDate.slice(8, 10);
  if (month === "02" && day === "29" && !leapYear(year)) return `${year}-02-28`;
  return `${year}-${month}-${day}`;
}

function dotDate(iso: string) {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function monthYear(iso: string) {
  const [year, month] = iso.split("-");
  return `${month}.${year}`;
}

export function solarWindows(birthDate: string, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || !Number.isFinite(+now)) return [];
  const today = now.toISOString().slice(0, 10);
  let start = now.getUTCFullYear();
  if (today < anniversary(birthDate, start)) start -= 1;
  return [start, start + 1].map((year, index) => {
    const from = anniversary(birthDate, year);
    const to = anniversary(birthDate, year + 1);
    return {
      year,
      label: `${dotDate(from)} — ${dotDate(to)}`,
      range: `${monthYear(from)} — ${monthYear(to)}`,
      title: index === 0 ? "Текущий" : "Следующий",
    };
  });
}

export function solarPeriod(
  profile: Profile,
  request: ReturnType<typeof forecastRequest>,
  now = new Date(),
): ForecastAnchor {
  const { birthDate, birthTime, birthLat, birthLng } = profile;
  if (!birthDate || !birthTime || profile.birthTimeUnknown || birthLat == null || birthLng == null) {
    throw new CalculationUnavailable();
  }
  const calculate = (year: number) =>
    calcSolarReturn(birthDate, birthTime, Number(birthLat), Number(birthLng), year);
  if (!Number.isFinite(+now)) throw new CalculationUnavailable();
  let start = calculate(request.year ?? now.getUTCFullYear());
  if (request.year == null) {
    // At New Year the neighbouring anniversary can fall in this UTC year.
    while (Date.parse(start.date) > +now) start = calculate(start.year - 1);
    let next = calculate(start.year + 1);
    if (Date.parse(next.date) <= +now) {
      start = next;
      next = calculate(start.year + 1);
    }
    if (request.next) start = next;
  }
  const end = calculate(start.year + 1);
  const duration = (Date.parse(end.date) - Date.parse(start.date)) / 86400000;
  if (!(duration > 364 && duration < 367)) throw new CalculationUnavailable();
  return {
    chart: start.chart,
    year: start.year,
    asOf: new Date(start.date),
    start: start.date,
    until: end.date,
    natalSun: start.chart.planets.find((p) => p.planet === "Солнце")!.longitude,
    solar: `Период соляра [${start.date}, ${end.date}) UTC. Дома рассчитаны для места рождения. Это не дата рождения.\n${formatSolarReturnForPrompt(start)}\n`,
  };
}

export function verifyFreshReturn(anchor: ForecastAnchor, natal: NatalChart | null) {
  const birthSun = natal?.planets.find((p) => p.planet === "Солнце")?.longitude;
  if (
    birthSun == null ||
    anchor.natalSun == null ||
    !(Math.abs(((anchor.natalSun - birthSun + 540) % 360) - 180) <= 0.0001)
  ) {
    throw new CalculationUnavailable();
  }
}

export function requireLayers(
  text: string,
  chart: NatalChart | null,
  valid: boolean,
  layers: { transits: string; progressions: string; arc: string; synastry: string },
) {
  if (
    !chart ||
    !valid ||
    !layers.transits ||
    (/прогресси/i.test(text) && !layers.progressions) ||
    (/дирекци|солнечн\S* дуг|солярн\S* дуг/i.test(text) && !layers.arc) ||
    (/синастри|совместимост/i.test(text) && !layers.synastry)
  ) {
    throw new CalculationUnavailable();
  }
}

export function isNonChartContext(text: string): boolean {
  return contextText(text, "memory").length > 0;
}
