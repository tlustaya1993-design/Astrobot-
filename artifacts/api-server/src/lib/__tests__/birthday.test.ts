import { expect, it, vi } from "vitest";
import { birthdayConflict } from "../birthday.js";
import { checkAnswer, UnverifiedAnswer } from "../answer-check.js";
import { forecastRequest } from "../forecast.js";

vi.mock("../astrology.js", () => ({}));
const birthDate = "1980-11-16";

it.each(["у меня др 16го", "ДР 16-го", "я родилась 16 ноября", "мой день рождения 16.11"])(
  "recognizes a correction without changing the requested return year: %s", (text) => {
    expect(forecastRequest(text, [], { method: "solar", year: 2027 }))
      .toMatchObject({ retry: true, isSolar: true, year: 2027 });
    expect(birthdayConflict(text, birthDate)).toBe(false);
  },
);

it.each(["**14 мая 2027** — день рождения", "День рождения (14 мая)",
  "Твой ДР 16 мая", "Ты родилась 14.11"])("rejects unsupported birthdays: %s", text => {
  expect(() => checkAnswer(text, { birthDate })).toThrow(UnverifiedAnswer);
});

it("keeps birthdays separate from return dates and unrelated events", () => {
  expect(() => checkAnswer("День рождения 16 ноября. Встреча 14 мая.", { birthDate })).not.toThrow();
  expect(forecastRequest("А что с работой 14 мая?", [], { method: "solar", year: 2027 }).retry).toBe(false);
});
