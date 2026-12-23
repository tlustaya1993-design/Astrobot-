import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import type { EphemerisData } from "../astrology.js";
import { parseEdition, signal, skyCalendar } from "../feed-edition.js";
import forecast from "../../routes/openai/daily-forecast.js";

const { model, hit } = vi.hoisted(() => ({ model: vi.fn(), hit: vi.fn() }));
vi.mock("@workspace/integrations-anthropic-ai", () => ({ resolveClaudeModelId: (name: string) => name }));
vi.mock("../metered-model.js", () => ({ meteredClaudeMessage: model }));
vi.mock("../model-usage.js", () => ({ recordForecastCacheHit: hit }));
vi.mock("@workspace/db", () => ({
  usersTable: { sessionId: "session_id" }, messages: {}, conversations: {},
  db: { select: () => ({ from: () => ({ where: () => ({
    limit: async () => [{ birthDate: "1980-02-10", birthTimeUnknown: true, email: "example@invalid.org" }],
  }) }) }) },
}));
vi.mock("../astrology.js", () => ({
  calcNatalChart: () => ({ sunSign: "Водолей" }),
  calcEphemeris: () => ({
    planets: [{ planet: "Луна", sign: "Рыбы" }],
    transitAspects: [],
    moonPhase: { name: "Растущая Луна", emoji: "☾", elongation: 90, voidOfCourse: false },
  }),
}));

function get(sessionId: string) {
  return new Promise<{ text: string; week: string; status?: number }>((resolve, reject) => {
    const req = { url: "/daily-forecast", method: "GET", sessionId } as unknown as Request;
    const res = { set: () => res, json: resolve, status: (status: number) => ({ json: () => resolve({ status, text: "", week: "" }) }) } as unknown as Response;
    forecast(req, res, reject);
  });
}

describe("personal feed", () => {
  it("provides the same dated sky notes without personal generation on missed days", () => {
    const notes = skyCalendar("2028-03-01");
    expect(Object.keys(notes)).toHaveLength(31);
    expect(notes["2028-02-29"]).toContain("Луна в Рыбах");
    expect(notes["2028-02-29"]).toContain("Удобно доводить то, что уже начато.");
    expect(notes["2028-02-29"]).not.toContain("%");
    expect(notes["2028-03-02"]).toBeUndefined();
    expect(skyCalendar("2028-03-01")).toBe(notes);
    expect(model).not.toHaveBeenCalled();
  });
  it("does not assert a natal Moon aspect for an unknown time", () => {
    const chart = { transitAspects: [{ transitPlanet: "Венера", natalPlanet: "Луна", aspect: "трин", orb: 0.3 }] } as EphemerisData;
    expect(signal(chart, true)).toBeNull();
    expect(signal(chart, false)).toContain("Венера");
  });
  it("does not substitute a made-up response for a missing mark or day", () => {
    expect(parseEdition("ДЕНЬ: Предложение.").energy).toBeUndefined();
    expect(() => parseEdition("НЕДЕЛЯ: Не прогноз дня")).toThrow();
    expect(parseEdition("**ДЕНЬ:** Первая строка.\nВторая строка.\n**НЕДЕЛЯ:** Неделя.")).toMatchObject({
      text: "Первая строка. Вторая строка.",
      week: "Неделя.",
    });
  });
  it("coalesces simultaneous requests, omits personal notes, retries failures, isolates profiles", async () => {
    model.mockResolvedValue({ content: [{ type: "text", text: "ДЕНЬ: День.\nНЕДЕЛЯ: Неделя.\nСИЛЫ: Можно.\nПАУЗА: Отдых." }] });
    const [a, b] = await Promise.all([get("a"), get("a")]);
    expect(a).toMatchObject({ text: "День.", week: "Неделя.", energy: "Можно.", rest: "Отдых." });
    expect(b).toEqual(a);
    expect(model).toHaveBeenCalledTimes(1);
    expect(hit).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(model.mock.calls)).not.toContain("example@invalid.org");
    model.mockRejectedValueOnce(new Error("test"));
    expect((await get("b")).status).toBe(500);
    expect((await get("b")).text).toBe("День.");
    expect(model).toHaveBeenCalledTimes(3);
  });
});
