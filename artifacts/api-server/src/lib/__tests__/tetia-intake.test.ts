import { describe, expect, it } from "vitest";
import {
  TetiaIntakeError,
  ensureYearReadingFootnote,
  geocodeBirthCity,
  parseBirthDate,
  parseBirthTime,
} from "../tetia-intake.js";

describe("tetia birth data", () => {
  it("accepts DD.MM.YYYY and ISO", () => {
    expect(parseBirthDate("14.03.1991")).toBe("1991-03-14");
    expect(parseBirthDate("1991-03-14")).toBe("1991-03-14");
  });

  it("rejects impossible dates", () => {
    expect(parseBirthDate("31.02.1991")).toBeNull();
    expect(parseBirthDate("завтра")).toBeNull();
  });

  it("treats a missing time as noon with the unknown flag", () => {
    expect(parseBirthTime(null)).toEqual({ time: "12:00", unknown: true });
    expect(parseBirthTime("7:05")).toEqual({ time: "07:05", unknown: false });
    expect(parseBirthTime("25:00")).toBeNull();
  });
});

describe("tetia geocode", () => {
  it("returns CITY_NOT_FOUND when Nominatim has no hits", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify([]), { status: 200 })) as typeof fetch;
    await expect(geocodeBirthCity("Неттакогогорода", fetchImpl)).rejects.toMatchObject({
      code: "CITY_NOT_FOUND",
      status: 422,
    });
    await expect(geocodeBirthCity("Неттакогогорода", fetchImpl)).rejects.toBeInstanceOf(
      TetiaIntakeError,
    );
  });
});

describe("year reading footnote", () => {
  it("appends the five-request note when the model omitted it", () => {
    const text = ensureYearReadingFootnote("**Год в целом**\nСдержанный цикл.");
    expect(text).toContain("5 бесплатных запросов");
    expect(text.startsWith("**Год в целом**")).toBe(true);
  });

  it("does not duplicate the note", () => {
    const once = ensureYearReadingFootnote("Уже есть 5 бесплатных запросов в чате.");
    expect(once.match(/5 бесплатн/g)?.length).toBe(1);
  });
});
