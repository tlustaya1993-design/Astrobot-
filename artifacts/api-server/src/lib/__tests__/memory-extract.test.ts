import { describe, expect, it } from "vitest";
import { parseMemoryFactsFromLlm } from "../memory-extract.js";

describe("parseMemoryFactsFromLlm", () => {
  it("parses bare JSON array", () => {
    expect(
      parseMemoryFactsFromLlm(
        '["Муж пользователя зовут Андрей", "Рассматривают переезд в Берлин"]',
      ),
    ).toEqual([
      "Муж пользователя зовут Андрей",
      "Рассматривают переезд в Берлин",
    ]);
  });

  it("parses fenced JSON that previously broke memory accumulation", () => {
    const raw =
      '```json\n["Работает дизайнером", "Дочь зовут Маша"]\n```';
    expect(parseMemoryFactsFromLlm(raw)).toEqual([
      "Работает дизайнером",
      "Дочь зовут Маша",
    ]);
  });

  it("returns [] on invalid JSON", () => {
    expect(parseMemoryFactsFromLlm("нет фактов")).toEqual([]);
  });

  it("caps at 3 facts and dedupes", () => {
    expect(
      parseMemoryFactsFromLlm(
        '["A", "a", "B", "C", "D"]',
      ),
    ).toEqual(["A", "B", "C"]);
  });
});
