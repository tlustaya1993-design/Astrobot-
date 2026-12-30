import { birthdayConflict } from "./birthday.js";
import { calcSynastry, type NatalChart, type PlanetPosition } from "./astrology.js";
import type { ForecastAnchor } from "./forecast.js";

export type Evidence = {
  birthDate?: string;
  solar?: NatalChart;
  natal?: NatalChart;
  owner?: NatalChart;
  transits?: PlanetPosition[];
  progressions?: PlanetPosition[];
  contact?: boolean;
  period?: ForecastAnchor;
};
export class UnverifiedAnswer extends Error {
  constructor(readonly reason = "unverified") {
    super("Unverified chart claim");
  }
}

const names = [
  "солнц",
  "лун",
  "меркури",
  "венер",
  "марс",
  "юпитер",
  "сатурн",
  "уран",
  "нептун",
  "плутон",
  "хирон",
  "лилит",
  "северн",
  "южн",
];
const signs = [
  "овен|овн[аеу]",
  "телец|тельц[аеу]",
  "близнец(?:ы|ах|ов)",
  "рак[аеу]?",
  "лев|льв[аеу]",
  "дев[аеуы]",
  "весы|весах",
  "скорпион[аеу]?",
  "стрелец|стрельц[аеу]",
  "козерог[аеу]?",
  "водоле[йея]",
  "рыб(?:ы|ах)",
];
const months = [
  "январ",
  "феврал",
  "март",
  "апрел",
  "мая|май",
  "июн",
  "июл",
  "август",
  "сентябр",
  "октябр",
  "ноябр",
  "декабр",
];
const planet = new RegExp(`(?<![а-яё])(${names.join("|")})[а-яё]*`, "gi");
const sign = new RegExp(`(?:^|в\\s+|во\\s+|[:—–-]\\s*)(солярном\\s+)?(${signs.join("|")})(?![а-яё])`, "i");
const numberedHouse = /(\d{1,2})(?:[-‑ ]?(?:м|й|ом|ый|го))?\s*дом[аеу]?/i;

function checkPeriod(line: string, period?: ForecastAnchor) {
  if (!/соляр|возвращени[ея] солнца|период (?:с|от) /i.test(line)) return;
  const dates = [...line.matchAll(/(?:(\d{4})-)?(\d{1,2})(?:[./](\d{1,2})|\s+([а-яё]+))(?:[./ ](\d{4}))?/gi)];
  for (const match of dates) {
    if (match[1]) continue;
    const month = match[3]
      ? +match[3]
      : months.findIndex((m) => new RegExp(`^(${m})`, "i").test(match[4])) + 1;
    if (!month || month > 12 || +match[2] < 1 || +match[2] > 31) continue;
    const after = line.slice(match.index! + match[0].length);
    const before = line.slice(0, match.index);
    // Clock times and aspect orbs are not calendar dates: 21:04, 4.7°.
    if (match[3] && (/[:\d]$/.test(before) || /^[:°\d]/.test(after) || /орб\S*\s*$/i.test(before))) continue;
    const end =
      /(?:до|по|заканчивается|конец|окончание)\s*$/i.test(before) ||
      /\d\s*[–—-]\s*$/i.test(before);
    const iso = end ? period?.until : period?.start;
    if (
      !iso ||
      +iso.slice(5, 7) !== month ||
      +iso.slice(8, 10) !== +match[2] ||
      (match[5] && +match[5] !== +iso.slice(0, 4))
    )
      throw new UnverifiedAnswer("period_date");
  }
  for (const [iso] of line.matchAll(/\d{4}-\d\d-\d\d/g)) {
    if (![period?.start?.slice(0, 10), period?.until?.slice(0, 10)].includes(iso))
      throw new UnverifiedAnswer("period_iso");
  }
  const years = line.match(/соляр[а-яё]*\s+(?:на\s+)?(\d{4})(?:\s*[–—-]\s*(\d{4}))?/i);
  if (years && (+years[1] !== period?.year || (years[2] && +years[2] !== +years[1] + 1)))
    throw new UnverifiedAnswer("period_year");
}

const OVERLAY_ASPECTS = new Set(["соединение", "оппозиция", "трин", "квадрат", "секстиль"]);

function planetName(stem: string, chart?: NatalChart) {
  return chart?.planets.find((item) => item.planet.toLowerCase().startsWith(stem))?.planet;
}

function checkSolarNatalOverlay(line: string, facts: Evidence) {
  if (!facts.solar || !facts.natal) return;
  if (!/попадает на|ложится на|накладывается на|соединя(?:ет|ется|ются)|конъюнкц/i.test(line)) return;
  if (!/соляр/i.test(line) || !/натал/i.test(line)) return;

  const solarBodies: string[] = [];
  const natalBodies: string[] = [];
  let mode: "solar" | "natal" | null = null;
  planet.lastIndex = 0;
  for (const match of line.matchAll(planet)) {
    const local = line.slice(Math.max(0, match.index! - 28), match.index! + match[0].length + 16);
    const name = planetName(match[1].toLowerCase(), facts.solar) ?? planetName(match[1].toLowerCase(), facts.natal);
    if (!name) continue;
    if (/натал/i.test(local)) mode = "natal";
    else if (/соляр/i.test(local)) mode = "solar";
    if (mode === "natal") natalBodies.push(name);
    else if (mode === "solar") solarBodies.push(name);
  }
  if (solarBodies.length === 0 || natalBodies.length === 0) return;

  const aspects = calcSynastry(facts.solar, facts.natal).aspects.filter((aspect) => OVERLAY_ASPECTS.has(aspect.aspect));
  for (const solar of new Set(solarBodies)) {
    for (const natal of new Set(natalBodies)) {
      if (!aspects.some((aspect) => aspect.planet1 === solar && aspect.planet2 === natal))
        throw new UnverifiedAnswer("solar_natal_overlay");
    }
  }
}

// Conservative Russian surface-form checks, not a proof of arbitrary natural language.
export function checkAnswer(text: string, facts: Evidence) {
  const clean = text.replace(/[*_#]/g, "");
  if (
    /карт[ау] пересч[еи]т|пересчита[лн]|пересчитано|пересмотрел[аи]? карт|сделал[аи]? пересч[её]т|заново рассчитал/i.test(
      clean,
    )
  )
    throw new UnverifiedAnswer("unsupported_recalculation");
  for (const line of clean.split(/\n|(?<=[.!?])\s+/)) {
    if (birthdayConflict(line, facts.birthDate)) throw new UnverifiedAnswer("birthday");
    checkPeriod(line, facts.period);
    if (/лунар|лунное возвращение/i.test(line) && /\d|знак|дом[аеу]? |асцендент/i.test(line))
      throw new UnverifiedAnswer("lunar");
    if (facts.period && /половин\S*\s+года|благоприятн\S*\s+период|сложн\S*\s+период|помесячн|по месяцам/i.test(line))
      throw new UnverifiedAnswer("solar_timing");
    if (facts.period && /не могу рассчитать соляр|рассчитать соляр заранее|соляр заранее/i.test(line))
      throw new UnverifiedAnswer("future_refusal");
    if (
      facts.period &&
      +facts.period.asOf > Date.now() &&
      /(?:сейчас|уже).{0,40}актив\S*\s+соляр|актив\S*\s+соляр\s+\d{4}/i.test(line)
    )
      throw new UnverifiedAnswer("future_as_current");
    if (
      facts.period &&
      /(?:могу|давай|предлагаю|хочешь|можешь|можно).{0,48}(?:точн\S*\s+транзит|календар\S*\s+событ|лунар|транзит\S*.{0,24}отдельн)|точн\S*\s+транзит\S*\s+года|транзит\S*.{0,40}(?:можешь|можно)\s+смотр/i.test(line)
    )
      throw new UnverifiedAnswer("unavailable_offer");
    checkSolarNatalOverlay(line, facts);
    if (/стеллиум/i.test(line)) {
      const charts = (/натал/i.test(line)
        ? [facts.natal]
        : /соляр/i.test(line)
          ? [facts.solar]
          : [facts.solar, facts.natal]
      ).filter((chart): chart is NatalChart => !!chart);
      const bodies = (chart: NatalChart) =>
        chart.planets.filter((item) => !["Хирон", "Лилит", "Северный Узел", "Южный Узел"].includes(item.planet));
      const clustered = (chart: NatalChart, stems: string[]) => {
        const found = stems.map((stem) => bodies(chart).find((item) => item.planet.toLowerCase().startsWith(stem)));
        if (found.some((item) => !item)) return false;
        const signs = new Set(found.map((item) => item!.sign));
        const houses = new Set(found.map((item) => item!.house).filter((house) => house != null));
        return signs.size === 1 || houses.size === 1;
      };
      const hasCluster = (chart: NatalChart) => {
        const counts = (key: (item: (typeof chart.planets)[number]) => string | number | undefined) => {
          const map = new Map<string | number, number>();
          for (const item of bodies(chart)) {
            const value = key(item);
            if (value == null) continue;
            map.set(value, (map.get(value) ?? 0) + 1);
          }
          return [...map.values()].some((count) => count >= 3);
        };
        return counts((item) => item.sign) || counts((item) => item.house);
      };
      const namedIn = (text: string) => {
        planet.lastIndex = 0;
        return [...new Set([...text.matchAll(planet)].map((match) => match[1].toLowerCase()))];
      };
      const after = namedIn(line.slice(line.search(/стеллиум/i)));
      const named = after.length ? after : namedIn(line);
      const denied = /(?:^|[^\p{L}])(?:нет|без|не)\s+стеллиум\p{L}*|стеллиум\p{L}*\s+нет/iu.test(line);
      if (denied) {
        if (named.length === 0 && charts.some(hasCluster)) throw new UnverifiedAnswer("stellium");
      } else {
        if (named.length > 0 && named.length < 3) throw new UnverifiedAnswer("stellium");
        if (named.length >= 3) {
          if (!charts.some((chart) => clustered(chart, named))) throw new UnverifiedAnswer("stellium");
        } else if (!charts.some(hasCluster)) throw new UnverifiedAnswer("stellium");
      }
    }
    if (
      /транзит|аспект|оппозиц|трин|секстил|квадрат|соединени|ретроград|ингресси/i.test(line) &&
      [...line.matchAll(/\d{1,2}[./]\d{1,2}|\d{4}-\d\d-|\d{1,2}\s+(?:янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)/gi)].some(
        (m) => !(/орб\S*\s*$/i.test(line.slice(Math.max(0, m.index - 8), m.index)) || /^°/.test(line.slice(m.index + m[0].length))),
      )
    )
      throw new UnverifiedAnswer("transit_date");
    const matches = [...line.matchAll(planet)];
    for (const [i, match] of matches.entries()) {
      const prefix = line.slice(0, match.index);
      const tail = line.slice(match.index! + match[0].length, matches[i + 1]?.index).trimStart();
      const found = tail.slice(0, 70).match(sign);
      let houseTail = tail.replace(/управител[ьяю]\s+\d{1,2}\s*-?\s*дом[аеу]?/gi, "");
      if (matches[i + 1])
        houseTail = houseTail.replace(/\d{1,2}(?:[-‑ ]?(?:м|й|ом|ый|го))?\s*дом[аеу]?\s*,?\s*$/i, "");
      const house =
        houseTail.slice(0, 65).match(numberedHouse) ||
        prefix.match(/\(\s*(\d{1,2})(?:[-‑ ]?(?:м|й|ом|ый|го))?\s*дом[аеу]?\s*,\s*$/i);
      if (!found && !house) continue;
      const label = prefix.slice(-35) + " " + tail.slice(0, 22);
      const ownerClaim = /ваш[аеуи]? |тво[яиёе] |у (?:вас|тебя)/i.test(prefix.slice(-22));
      if (facts.contact && ownerClaim && /соляр|транзит|прогресси/i.test(label)) throw new UnverifiedAnswer("subject");
      if (!facts.contact && /у (?:него|неё|партнёра|мужа|ребёнка)/i.test(label)) throw new UnverifiedAnswer("subject");
      const positions =
        facts.contact && ownerClaim
          ? facts.owner?.planets
          : /натал/i.test(label)
            ? facts.natal?.planets
            : /транзит/i.test(label)
              ? facts.transits
              : /прогресси/i.test(label)
                ? facts.progressions
                : /соляр/i.test(label)
                  ? facts.solar?.planets
                  : (facts.solar ?? facts.natal)?.planets;
      const p = positions?.find((v) => v.planet.toLowerCase().startsWith(match[1].toLowerCase()));
      const expected = found && signs.find((s) => new RegExp(`^(${s})$`, "i").test(found[2]));
      if (
        !p ||
        (expected && !new RegExp(`^(${expected})`, "i").test(p.sign)) ||
        (house && p.house !== +house[1])
      )
        throw new UnverifiedAnswer("planet_position");
    }
  }
}

function renameShortStellium(sentence: string) {
  const swap = (from: string, to: string) =>
    sentence.replace(new RegExp(from, "giu"), (word) =>
      word[0] === word[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to,
    );
  return swap("стеллиуме", "соединении")
    .replace(/стеллиума/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединения" : "соединения"))
    .replace(/стеллиумом/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединением" : "соединением"))
    .replace(/стеллиумы/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединения" : "соединения"))
    .replace(/стеллиумов/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединений" : "соединений"))
    .replace(/стеллиумах/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединениях" : "соединениях"))
    .replace(/стеллиумам/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединениям" : "соединениям"))
    .replace(/стеллиум/giu, (word) => (word[0] === word[0].toUpperCase() ? "Соединение" : "соединение"));
}

export function repairShortStellium(text: string, facts: Evidence) {
  return text
    .split(/(\n+)/)
    .map((block) => {
      if (/^\n+$/.test(block) || !/стеллиум/i.test(block)) return block;
      return block
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => {
          if (!/стеллиум/i.test(sentence)) return sentence;
          if (/(?:^|[^\p{L}])(?:нет|без|не)\s+стеллиум\p{L}*|стеллиум\p{L}*\s+нет/iu.test(sentence)) return sentence;
          try {
            checkAnswer(sentence, facts);
            return sentence;
          } catch (err) {
            if (!(err instanceof UnverifiedAnswer) || err.reason !== "stellium") return sentence;
          }
          planet.lastIndex = 0;
          const named = [...new Set([...sentence.matchAll(planet)].map((match) => match[1].toLowerCase()))];
          return named.length > 0 && named.length < 3 ? renameShortStellium(sentence) : sentence;
        })
        .join(" ");
    })
    .join("");
}

export function keepVerifiedAnswer(text: string, facts: Evidence) {
  try {
    checkAnswer(text, facts);
    return text;
  } catch (err) {
    if (!(err instanceof UnverifiedAnswer)) throw err;
  }
  const kept = text
    .split(/(\n+)/)
    .map((block) => {
      if (/^\n+$/.test(block)) return block;
      return block
        .split(/(?<=[.!?])\s+/)
        .filter((sentence) => {
          if (!sentence.trim()) return false;
          try {
            checkAnswer(sentence, facts);
            return true;
          } catch (err) {
            if (err instanceof UnverifiedAnswer) return false;
            throw err;
          }
        })
        .join(" ");
    })
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (kept.length < 40) return;
  checkAnswer(kept, facts);
  return kept;
}
