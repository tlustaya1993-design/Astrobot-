import type { SolarCard, SolarHeader, SolarPlace } from "@workspace/db";
import { CITIES, normalizeCityQuery } from "./city-catalog.js";
import { getIanaTimezone } from "./timezoneUtils.js";
import { CalculationUnavailable, type ForecastAnchor } from "./forecast.js";
import { relocateSolarReturn, formatSolarReturnForPrompt } from "./astrology.js";

export function parsePlace(value: unknown): SolarPlace {
  const p = value as SolarPlace;
  if (!p || typeof p.label !== "string" || !/^[\p{L}\p{M}0-9 ,.'’()\-–]+$/u.test(p.label) ||
      !p.label.trim() || p.label.length > 180 || !Number.isFinite(p.lat) || Math.abs(p.lat) > 90 ||
      !Number.isFinite(p.lng) || Math.abs(p.lng) > 180)
    throw new CalculationUnavailable("Выбери город из подсказок.");
  return { label: p.label.trim(), lat: p.lat, lng: p.lng, provisional: p.provisional === true };
}

function forms(name: string) {
  const n = normalizeCityQuery(name);
  const genitive = /а$/.test(n) ? n.slice(0, -1) + "ы"
    : /я$/.test(n) ? n.slice(0, -1) + "и"
    : /ь$/.test(n) ? n.slice(0, -1) + "и"
    : /й$/.test(n) ? n.slice(0, -1) + "я"
    : /ия$/.test(n) ? n.slice(0, -1) + "и"
    : /[бвгджзклмнпрстфхцчшщ]$/.test(n) ? n + "а"
    : n;
  return [n, n.replace(/(?:а|я|ь|й|о|е)$/u, "") + "е", n.replace(/ь$/, "и"),
    n.replace(/(?:а|я|ь|й)$/u, "") + "у", n.replace(/ия$/, "ии"), genitive];
}
const catalog = CITIES.map(c => ({ ...c, keys: [c.name, ...(c.aliases ?? [])].flatMap(forms) }));

export function textPlace(text: string, reply = false): SolarPlace | undefined {
  const q = normalizeCityQuery(text.replace(/[!?;:«»—]/g, " "));
  if (/ (?:или|либо) |(?:^| )не (?:в|во|для|на|по) /.test(q)) return;
  const found = catalog.filter(c => c.keys.some(k => {
    const at = (" " + q + " ").indexOf(" " + k + " ");
    if (at < 0) return false;
    const before = q.slice(0, at).trim();
    if (/(?:живу|родил(?:ся|ась)|перееду|работаю|учусь) (?:в|во)$/.test(before)) return false;
    return (reply && !before) || /(?:^| )(?:в|во|для|на|по|город|городе|место|выбираю|будет|соляр|соляра|соляр (?:на )?\d{4}|встречу|встречаю)$/.test(before);
  }));
  if (found.length !== 1) return;
  const c = found[0];
  return { label: c.name, lat: c.lat, lng: c.lng };
}

export function asksSolarMove(text: string) {
  return /другой город|измени\S*\s+город|сменить город|поменя\S*\s+город/i.test(text)
    || (/(?:пересчита|пересч[её]т)/i.test(text) && /(?:для|на|в|во|по)\s+[\p{L}-]{3,}/iu.test(text));
}

export function homePlace(memories: { content: string }[]) {
  const candidates = memories.filter(m => /^(?:я |пользователь )?(?:жив[уеё]т?|проживаю|проживает) в /i.test(m.content))
    .map(m => textPlace(m.content.replace(/^.*? в /i, ""), true)).filter((p): p is SolarPlace => !!p);
  return new Set(candidates.map(p => p.label)).size === 1 ? candidates[0] : undefined;
}

export function rememberedPlaces(memories: { content: string }[], previous?: SolarPlace) {
  const found: SolarPlace[] = [];
  const add = (place: SolarPlace | undefined, hint: string) => {
    if (!place || found.some((item) => item.label === place.label)) return;
    found.push({ label: place.label, lat: place.lat, lng: place.lng, hint });
  };
  add(previous, "Прошлый соляр");
  add(homePlace(memories), "Город проживания");
  for (const memory of memories) {
    const named = textPlace(memory.content.replace(/^.*?(?:в|во)\s+/i, ""), true);
    add(named, "Из памяти");
  }
  return found.slice(0, 4);
}

export function periodQuestion() {
  return "Какой соляр смотрим?";
}

function genderKind(gender?: string | null) {
  const value = (gender ?? "").trim().toLowerCase();
  if (!value) return "unknown";
  if (/(female|woman|girl|жен|девуш)/.test(value) || value === "f") return "female";
  if (/(^male$|^man$|^boy$|муж|парен)/.test(value) || value === "m") return "male";
  return "unknown";
}

export function cityQuestion(_year?: number, future?: boolean, gender?: string | null, contact?: string) {
  if (contact) return "В каком городе встречать соляр контакта «" + contact + "»?";
  const kind = genderKind(gender);
  if (future) {
    return kind === "unknown"
      ? "Где ты планируешь встретить этот соляр?"
      : "В каком городе планируешь встретить этот соляр?";
  }
  if (kind === "female") return "В каком городе ты встретила этот соляр?";
  if (kind === "male") return "В каком городе ты встретил этот соляр?";
  return "Где ты встречал(а) этот соляр?";
}

export function unknownLabel(future?: boolean) {
  return future ? "Пока не знаю" : "Не помню";
}

export function localReturn(anchor: ForecastAnchor, place: SolarPlace) {
  const zone = getIanaTimezone(place.lat, place.lng);
  if (!zone) throw new CalculationUnavailable("Не удалось определить часовой пояс. Уточни город.");
  const day = anchor.asOf.toLocaleDateString("ru-RU", { timeZone: zone });
  const time = anchor.asOf.toLocaleTimeString("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
  return { day, stamp: day + ", " + time + " (" + zone + ")" };
}

export function confirmPlace(anchor: ForecastAnchor, place: SolarPlace, birthday: string, prior?: SolarCard) {
  const { day, stamp } = localReturn(anchor, place);
  const p = prior?.candidate;
  if (day.slice(0, 5) === birthday.slice(8, 10) + "." + birthday.slice(5, 7) ||
      (p && p.lat === place.lat && p.lng === place.lng && prior?.confirmDate === stamp)) return;
  return stamp;
}

export function placeCaption(place: SolarPlace) {
  const city = CITIES.find((item) => item.name === place.label)
    ?? CITIES.find((item) => Math.abs(item.lat - place.lat) < 0.05 && Math.abs(item.lng - place.lng) < 0.05);
  return city?.country ? `${city.name}, ${city.country}` : place.label;
}

function localParts(iso: string, zone: string) {
  const date = new Date(iso);
  return {
    day: date.toLocaleDateString("en-CA", { timeZone: zone }),
    time: date.toLocaleTimeString("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }),
  };
}

export function solarHeader(anchor: ForecastAnchor, place: SolarPlace, recalculated = false): SolarHeader {
  const zone = getIanaTimezone(place.lat, place.lng);
  if (!zone || !anchor.start || !anchor.until) throw new CalculationUnavailable("Не удалось определить часовой пояс. Уточни город.");
  const start = localParts(anchor.start, zone);
  const end = localParts(anchor.until, zone);
  return {
    year: anchor.year,
    place: placeCaption(place),
    periodFrom: start.day,
    periodTo: end.day,
    returnTime: start.time,
    provisional: place.provisional === true,
    recalculated,
    calculation: { utc: anchor.start, untilUtc: anchor.until, timezone: zone },
  };
}

export function applyPlace(anchor: ForecastAnchor, place: SolarPlace, recalculated = false) {
  const date = anchor.start!;
  const chart = relocateSolarReturn(date, anchor.natalSun!, place.lat, place.lng);
  const header = solarHeader(anchor, place, recalculated);
  anchor.chart = chart;
  anchor.solar = "Место встречи: " + header.place + ". Период соляра с " + header.periodFrom +
    " по " + header.periodTo + ". Это не дата рождения.\n" +
    (place.provisional ? "Предварительный расчёт: дома, ASC и MC условны и зависят от места встречи соляра.\n" : "") +
    formatSolarReturnForPrompt({ chart, date, year: anchor.year }) + "\n";
  return header;
}
