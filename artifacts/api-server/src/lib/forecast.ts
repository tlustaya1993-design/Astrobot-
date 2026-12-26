import { calcSolarReturn, formatSolarReturnForPrompt, type NatalChart } from "./astrology.js";

export type ForecastAnchor = {
  year: number;
  asOf: Date;
  solar?: string;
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
  /ошиб|неверн|неправил|не так|пересчит|пересчёт|пересчет|исправ|перепут|родил|дата рождения|не мой|не моя/i;
const yearPattern = /(?<!\d)\d{4}(?!\d)/g;

export function forecastRequest(text: string, previous: string[] = []) {
  const retry = correction.test(text);
  // Only recover method/period from a user's request, never positions or assistant text.
  const last = previous.at(-1);
  const prior =
    retry && last && (solar.test(last) || correction.test(last))
      ? [...previous].reverse().find((q) => solar.test(q))
      : undefined;
  const clean = (q: string) =>
    q.replace(
      /\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)\s+\d{4}/gi,
      "",
    );
  const hasPeriod = /\d{4}|текущ|следующ|ближайш/i.test(clean(text));
  const question = prior && !hasPeriod ? prior : text;
  const includeSolar = Boolean(prior && hasPeriod && !solar.test(text));
  const isSolar = includeSolar || solar.test(question) || /на следующ\S* день рождения/i.test(question);
  const years = [...new Set((clean(question).match(yearPattern) ?? []).map(Number))];
  if (
    isSolar &&
    (years.some((y) => y < 1000 || y > 9997) ||
      years.length > 2 ||
      (years.length === 2 && years[1] !== years[0] + 1))
  ) {
    throw new CalculationUnavailable("Уточните один год начала соляра.");
  }
  if (
    /ближайш\S*\s+12\s+месяц|с января по декабрь|календарн\S*\s+(?:\d{4}\s+)?год/i.test(question) ||
    (!isSolar && /прогноз|транзит/i.test(question) && years.length)
  ) {
    throw new CalculationUnavailable(
      "Для прогноза на весь интервал нет проверенного календаря транзитов. Можно запросить соляр с указанием года.",
    );
  }
  return {
    retry,
    isSolar,
    year: isSolar ? years[0] : undefined,
    next: /следующ|ближайш|будущ/i.test(question),
    unavailable:
      /первичн\S* дирекци|ингресси|(?:даты|период\S*|календарь) ретроград|точн\S* дат\S* (?:аспект|транзит)/i.test(
        text,
      ),
    lunar: /лунар|лунн\S*\s+возвращени/i.test(question),
  };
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
    year: start.year,
    asOf: new Date(start.date),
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

// Legacy memory and dialog state can contain claims copied from generated answers.
export function isNonChartContext(text: string): boolean {
  return !/соляр|лунар|натал|транзит|аспект|куспид|асцендент|ретроград|прогресси|дирекци|[0-9]|°|солнц|лун[аеуы]|меркур|венер|марс|юпитер|сатурн|уран|нептун|плутон|овен|овн[ае]|телец|тельц|близнец|раке|льве|деве|весах|скорпион|стрелец|стрельц|козерог|водоле|рыбах|рождени/i.test(
    text,
  );
}
