import { describe, expect, it } from "vitest";
import type { Message } from "@workspace/db";
import { checkAnswer, keepVerifiedAnswer, repairShortStellium, UnverifiedAnswer } from "../answer-check.js";
import { contextText, dialogue, personalMemory, scopedHistory } from "../chat-context.js";
import { forecastRequest, solarPeriod } from "../forecast.js";
import { calcNatalChart } from "../astrology.js";
import { detectInvitationHookTail } from "../follow-up-chips-llm.js";

const profile = { birthDate: "1993-11-16", birthTime: "12:00", birthLat: 51.48, birthLng: 0 };
const period = solarPeriod(profile, forecastRequest("соляр на 2027"));
const facts = { period, solar: period.chart, natal: calcNatalChart("1993-11-16", "12:00", 51.48, 0) };
const legacy = [
  { role: "user", content: "Соляр 2026–2027" },
  {
    role: "assistant",
    content:
      "1. Важно составить бюджет.\n2. Есть варианты сохранить отношения.\nСолнце в Тельце. Соляр с 14 мая.",
  },
] as Message[];

describe("dialogue boundaries", () => {
  it.each([
    "Почему ты так считаешь?",
    "Расскажи подробнее",
    "А что насчёт денег?",
    "Что ты имел в виду во втором пункте?",
    "Продолжай",
    "Да",
    "А если я не хочу разводиться?",
    "Ты ошибся, пересчитай",
    "А что с карьерой весной?",
    "А что будет в апреле?",
  ])("inherits a confirmed interval: %s", (q) => {
    const messages = dialogue(scopedHistory(legacy, "subject:self", false), q);
    expect(messages.at(-1)?.content).toBe(q);
    expect(messages.find((m) => m.role === "assistant")?.content).toContain(
      "2. Есть варианты сохранить отношения.",
    );
    expect(JSON.stringify(messages)).not.toMatch(/Тельце|14 мая/);
    expect(forecastRequest(q, ["Соляр 2026–2027"])).toMatchObject({ method: "solar", year: 2026 });
    expect(forecastRequest(q, Array(50).fill("далее"), { method: "solar", year: 2027 })).toMatchObject({
      method: "solar",
      year: 2027,
    });
  });
  it.each([
    "Мне 33 года",
    "Мой доход составлял 180 000 рублей",
    "В 2027 году хочу купить квартиру",
    "Мы с мужем вместе 10 лет",
    "У меня двое детей",
    "Я хочу запустить собственный продукт",
    "Мой муж родился 28 августа",
    "Мне интересна астрология",
  ])("keeps personal context: %s", (text) => {
    expect(contextText(text, "user")).toBe(text);
    expect(personalMemory(text)).toContain(text);
  });
  it("keeps intro interpretations while quarantining untrusted facts", () => {
    expect(dialogue([legacy[1]], "Да").map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(personalMemory("Меркурий в Близнецах. Мне 33 года.")).toContain("33");
    expect(personalMemory("Меркурий в Близнецах. Мне 33 года.")).not.toContain("Близнецах");
    expect(scopedHistory(legacy, "subject:contact:3", true)).toEqual([]);
    expect(detectInvitationHookTail("Разбор.\n\nЕсли хочешь, могу посмотреть карьеру.")).toBe(true);
  });
  it("distinguishes calendar, ambiguous, unsupported and mixed requests", () => {
    expect(forecastRequest("Рассчитай соляр")).toMatchObject({ isSolar: true, year: undefined });
    for (const text of [
      "Что меня ждёт в следующем году?",
      "Прогноз на календарный 2027 год",
      "А что будет в апреле?",
    ])
      expect(() => forecastRequest(text)).toThrow();
    expect(forecastRequest("Лунар").lunar).toBe(true);
    expect(forecastRequest("Мой натал и лунар")).toMatchObject({ lunar: false, limited: true });
    expect(forecastRequest("Транзиты без точных дат")).toMatchObject({
      method: "transits",
      unavailable: false,
    });
    expect(forecastRequest("Прогрессии", [], { method: "solar", year: 2027 }).isSolar).toBe(false);
    expect(forecastRequest("Солнечная дуга").method).toBe("arc");
    expect(forecastRequest("Расскажи про мой характер", ["Соляр 2026–2027"], { method: "solar", year: 2026 }))
      .toMatchObject({ method: "natal", isSolar: false });
    expect(forecastRequest("Какой у меня асцендент?", [], { method: "solar", year: 2026 }).method).toBe("natal");
    expect(forecastRequest("А что насчёт денег?", [], { method: "solar", year: 2026 }))
      .toMatchObject({ method: "solar", year: 2026 });
  });
});
describe("output is verified independently of input", () => {
  it.each([
    "Солнце в Тельце",
    "Меркурий в Близнецах",
    "Венера в Овне",
    "Соляр с 14 мая 2027 по 14 мая 2028",
    "Соляр с 16 ноября 2027 до 14 мая 2028",
    "Соляр 2026–2027",
    "Солнце в 5-м доме",
    "Я пересчитал карту.",
    "Точный аспект Марса 12 февраля",
    "Транзит 14.02.2027",
  ])("rejects %s", (line) => {
    expect(() => checkAnswer(line, facts)).toThrow(UnverifiedAnswer);
  });
  it("rejects a claim about a different subject", () => {
    expect(() => checkAnswer("У мужа Солнце в Скорпионе", facts)).toThrow(UnverifiedAnswer);
    expect(() =>
      checkAnswer("Ваше Солнце в Скорпионе", {
        ...facts,
        contact: true,
        owner: calcNatalChart("1993-05-14", "12:00", 51.48, 0),
      }),
    ).toThrow(UnverifiedAnswer);
  });
  it("allows grounded claims, personal quantities and alternatives", () => {
    expect(() =>
      checkAnswer("Соляр 2027–2028. Солнце в Скорпионе в 6-м доме. Бюджет 180 000 рублей.", facts),
    ).not.toThrow();
    expect(() => checkAnswer("Меркурий в Скорпионе. Венера в Стрельце.", facts)).not.toThrow();
    expect(() =>
      checkAnswer("Соляр 2027 рассчитан на момент — 16 ноября 2027, 21:04 по Москве.", facts),
    ).not.toThrow();
    expect(() => checkAnswer("Луна соляра ☍ Марс соляра (орб 4.7°).", facts)).not.toThrow();
    expect(() =>
      checkAnswer("Марс в квадрате к Юпитеру (орб 0.3°). Луна в 12-м доме, Марс в 6-м.", facts),
    ).not.toThrow();
    expect(() =>
      checkAnswer("Нужно тебе (6-й дом, Марс) и общее пространство (12-й дом, Луна).", facts),
    ).not.toThrow();
  });
  it("rejects a two-planet stellium, unsupported timing and unavailable offers", () => {
    const bare = {
      ...facts,
      solar: { ...facts.solar!, aspectPatterns: [] },
      natal: { ...facts.natal!, aspectPatterns: [] },
    };
    expect(() => checkAnswer("В соляре стеллиум Марса и Юпитера.", bare)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("Стеллиум Марса и Юпитера.", facts)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("В натале стеллиум Солнца, Меркурия и Венеры.", facts)).not.toThrow();
    expect(() => checkAnswer("В натале Солнце в Скорпионе, стеллиум Марса, Сатурна и Урана.", {
      ...facts,
      natal: {
        ...facts.natal!,
        planets: facts.natal!.planets.map((item) =>
          ["Марс", "Сатурн", "Уран"].includes(item.planet) ? { ...item, sign: "Козерог", house: 9 } : item,
        ),
      },
    })).not.toThrow();
    expect(() => checkAnswer("Стеллиум Меркурия, Венеры и Сатурна.", {
      ...facts,
      solar: {
        ...facts.solar!,
        aspectPatterns: [],
        planets: facts.solar!.planets.map((item) =>
          ["Меркурий", "Венера", "Сатурн"].includes(item.planet) ? { ...item, house: 10 } : item,
        ),
      },
    })).not.toThrow();
    expect(() => checkAnswer("Во второй половине года выше вероятность знакомств.", facts)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("Если хочешь, могу посмотреть точные транзиты года.", facts)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("Конкретные даты — это транзиты, которые ты можешь смотреть отдельно.", facts)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("Марс и Юпитер в соединении.", facts)).not.toThrow();
    const spread = ["Овен", "Телец", "Близнецы", "Рак", "Лев", "Дева", "Весы", "Скорпион", "Стрелец", "Козерог"] as const;
    const noCluster = {
      ...bare,
      solar: {
        ...bare.solar!,
        planets: bare.solar!.planets.map((item, index) => ({ ...item, sign: spread[index % spread.length], house: (index % 10) + 1 })),
      },
      natal: {
        ...bare.natal!,
        planets: bare.natal!.planets.map((item, index) => ({ ...item, sign: spread[(index + 3) % spread.length], house: (index % 10) + 1 })),
      },
    };
    expect(() => checkAnswer("В соляре нет стеллиума.", noCluster)).not.toThrow();
    expect(() => checkAnswer("Это не стеллиум: Марс и Юпитер рядом.", noCluster)).not.toThrow();
    expect(repairShortStellium("В соляре стеллиум Марса и Юпитера.", facts)).toBe("В соляре соединение Марса и Юпитера.");
    expect(keepVerifiedAnswer(
      "В соляре стеллиум Марса и Юпитера. Год про смену формата работы, денег и опоры, без выдуманных положений.",
      facts,
    )).toBe("Год про смену формата работы, денег и опоры, без выдуманных положений.");
  });
  it("rejects a refusal to read the already calculated next solar", () => {
    expect(() => checkAnswer("Я не могу рассчитать соляр заранее.", facts)).toThrow(UnverifiedAnswer);
    if (+period.asOf > Date.now())
      expect(() => checkAnswer("Сейчас у тебя активен соляр 2027.", facts)).toThrow(UnverifiedAnswer);
    expect(() => checkAnswer("Соляр 2027–2028. Солнце в Скорпионе в 6-м доме.", facts)).not.toThrow();
  });
  it("rejects swapped solar nodes and accepts the calculated places", () => {
    const north = facts.solar!.planets.find((item) => item.planet === "Северный Узел")!;
    const south = facts.solar!.planets.find((item) => item.planet === "Южный Узел")!;
    expect(() => checkAnswer(`Северный Узел: ${north.sign}, ${north.house} дом. Южный Узел: ${south.sign}, ${south.house} дом.`, facts)).not.toThrow();
    expect(() => checkAnswer(`Северный Узел: ${south.sign}, ${south.house} дом. Южный Узел: ${north.sign}, ${north.house} дом.`, facts)).toThrow(UnverifiedAnswer);
  });
  it("rejects a solar-natal overlay that only shares a house number", () => {
    expect(() =>
      checkAnswer("Солнце соляра соединяется с твоим натальным Солнцем.", facts),
    ).not.toThrow();
    expect(() =>
      checkAnswer("Солнце соляра во 2-м доме попадает на твою натальную Луну и Марс во 2-м доме.", facts),
    ).toThrow(UnverifiedAnswer);
  });
});
