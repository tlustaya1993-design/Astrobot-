import { describe, expect, it } from "vitest";
import { calcNatalChart, calcSolarReturn, formatSolarNatalOverlayForPrompt, formatSolarReturnForPrompt, relocateSolarReturn, validateSolarChart } from "../astrology.js";
import { sweBody, sweHouses } from "../swissephAdapter.js";
import {
  CalculationUnavailable,
  forecastRequest,
  isNonChartContext,
  requireLayers,
  selectSubject,
  solarPeriod,
  solarWindows,
  subjectKey,
  verifyFreshReturn,
} from "../forecast.js";

const birth = ["1993-11-16", "12:00", 51.48, 0] as const;
const profile = { birthDate: birth[0], birthTime: birth[1], birthLat: birth[2], birthLng: birth[3] };

describe("solar return with the real Swiss Ephemeris", () => {
  it("matches the ephemeris at the returned second, Placidus sectors and aspect geometry", () => {
    const { chart, date } = calcSolarReturn(...birth, 2027);
    const jd = Date.parse(date) / 86400000 + 2440587.5;
    const { cusps, ascendant, mc } = sweHouses(jd, birth[2], birth[3]);
    expect(cusps).toHaveLength(12);
    expect(chart.houses).toEqual(cusps);
    expect(cusps[0]).toBeCloseTo(ascendant, 6);
    expect(cusps[9]).toBeCloseTo(mc, 6);
    const bodies = ["sun", "moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn",
      "Uranus", "Neptune", "Pluto", "Chiron", "northNode", "northNode", "lilith"];
    expect(chart.planets).toHaveLength(bodies.length);
    const distances = new Map<string, number>();
    chart.planets.forEach((p, i) => {
      const offset = p.planet === "Южный Узел" ? 180 : 0;
      const longitude = (sweBody(jd, bodies[i]).longitude + offset) % 360;
      expect(p.longitude).toBeCloseTo(longitude, 6);
      distances.set(p.planet, longitude);
      const h = p.house! - 1;
      const start = cusps[h], end = cusps[(h + 1) % 12];
      expect(start < end ? longitude >= start && longitude < end : longitude >= start || longitude < end).toBe(true);
    });
    const angles = { соединение: 0, оппозиция: 180, трин: 120, квадрат: 90, секстиль: 60,
      квинконс: 150, полуквадрат: 45, сесквиквадрат: 135 };
    expect(chart.aspects.length).toBeGreaterThan(0);
    for (const a of chart.aspects) {
      const delta = Math.abs(distances.get(a.planet1)! - distances.get(a.planet2)!);
      const orb = Math.abs(Math.min(delta, 360 - delta) - angles[a.aspect]);
      expect(Math.abs(a.orb - orb)).toBeLessThanOrEqual(0.050001);
    }
  });

  // Independent Skyfield DE421, apparent geocentric Sun, true ecliptic of date.
  it.each([
    ["00:00", 2027, "2027-11-16T06:04:20Z"],
    ["12:00", 2026, "2026-11-16T12:11:13Z"],
    ["12:00", 2027, "2027-11-16T18:05:02Z"],
    ["12:00", 2028, "2028-11-15T23:47:22Z"],
  ] as const)("DE421 %s %i", (time, year, expected) => {
    const result = calcSolarReturn(birth[0], time, 51.48, 0, year);
    expect(Math.abs(Date.parse(result.date) - Date.parse(expected))).toBeLessThan(60000);
  });

  it.each([
    ...Array.from({ length: 12 }, (_, i) => `1993-${String(i + 1).padStart(2, "0")}-16`),
    "2000-02-29",
    "1993-01-01",
    "1993-12-31",
    "2024-03-20",
  ])("returns near anniversary for %s", (date) => {
    const natal = calcNatalChart(date, "12:00", 51.48, 0);
    for (const year of [2026, 2027, 2028, 2100]) {
      const result = calcSolarReturn(date, "12:00", 51.48, 0, year);
      const delta = result.chart.planets[0].longitude - natal.planets[0].longitude;
      expect(Math.abs(((delta + 540) % 360) - 180)).toBeLessThan(0.0001);
      expect(Math.abs(Date.parse(result.date) - Date.parse(year + date.slice(4)))).toBeLessThan(3 * 86400000);
    }
  });

  it("fails closed for missing, invalid or internally inconsistent data", () => {
    expect(() => calcSolarReturn("1993-02-29", "12:00", 0, 0, 2027)).toThrow();
    expect(() => calcSolarReturn(...birth, NaN)).toThrow();
    expect(() => calcSolarReturn(birth[0], null, 0, 0, 2027)).toThrow();
    const { chart } = calcSolarReturn(...birth, 2027);
    const target = chart.planets[0].longitude;
    expect(() => validateSolarChart(chart, target + 180)).toThrow();
    const wrong = structuredClone(chart);
    wrong.aspects[0].orb += 1;
    expect(() => validateSolarChart(wrong, target)).toThrow();
    for (const planet of ["Меркурий", "Венера"]) {
      const copy = structuredClone(chart);
      const p = copy.planets.find((x) => x.planet === planet)!;
      p.longitude = 70;
      p.sign = "Близнецы";
      expect(() => validateSolarChart(copy, target)).toThrow();
    }
  });
});

describe("chat preflight", () => {
  it("separates the active, next and explicitly requested intervals", () => {
    const anchor = solarPeriod(profile, forecastRequest("соляр 2026–2027"));
    const boundary = new Date(anchor.until!);
    expect(solarPeriod(profile, forecastRequest("текущий соляр"), new Date(+boundary - 1)).year).toBe(2026);
    expect(solarPeriod(profile, forecastRequest("текущий соляр"), boundary).year).toBe(2027);
    expect(solarPeriod(profile, forecastRequest("соляр на следующий день рождения"), boundary).year).toBe(
      2028,
    );
    expect(forecastRequest("подробный соляр на 2027 год с транзитами").year).toBe(2027);
    expect(forecastRequest("соляр 26-27").year).toBe(2026);
    expect(forecastRequest("соляр 2026-27").year).toBe(2026);
    expect(forecastRequest("соляр 2026/2027").year).toBe(2026);
    expect(solarPeriod(profile, forecastRequest("текущий соляр"), new Date("2026-12-28T12:00:00Z")).year).toBe(2026);
    const yearEnd = new Date("2026-12-30T12:00:00Z");
    expect(forecastRequest("Следующий соляр")).toMatchObject({ isSolar: true, next: true, year: undefined });
    expect(forecastRequest("А теперь рассчитай мой следующий соляр.")).toMatchObject({ isSolar: true, next: true });
    expect(solarWindows("1993-11-16", yearEnd).map((item) => [item.year, item.title])).toEqual([
      [2026, "Текущий"],
      [2027, "Следующий"],
    ]);
    expect(solarPeriod(profile, forecastRequest("Следующий соляр"), yearEnd)).toMatchObject({ year: 2027 });
    expect(+solarPeriod(profile, forecastRequest("Следующий соляр"), yearEnd).asOf).toBeGreaterThan(+yearEnd);
    expect(solarPeriod(profile, forecastRequest("А теперь рассчитай мой следующий соляр."), yearEnd).year).toBe(2027);
    expect(forecastRequest("мой др в 2026", [], { method: "solar", year: 2027 }).year).toBe(2026);
    expect(forecastRequest("я про 26-27", [], { method: "solar", year: 2027 }).year).toBe(2026);
    expect(forecastRequest("соляр").year).toBeUndefined();
    expect(solarWindows("1993-11-16", new Date("2026-12-28T12:00:00Z"))).toEqual([
      { year: 2026, label: "16.11.2026 — 16.11.2027", range: "11.2026 — 11.2027", title: "Текущий" },
      { year: 2027, label: "16.11.2027 — 16.11.2028", range: "11.2027 — 11.2028", title: "Следующий" },
    ]);
    expect(solarWindows("1993-05-14", new Date("2026-03-01T12:00:00Z"))[0]).toEqual({
      year: 2025, label: "14.05.2025 — 14.05.2026", range: "05.2025 — 05.2026", title: "Текущий",
    });
    expect(solarWindows("2000-02-29", new Date("2027-03-01T12:00:00Z"))[0].label).toBe("28.02.2027 — 29.02.2028");
    for (const q of ["прогноз с января по декабрь 2027", "на ближайшие 12 месяцев", "соляр 2026–2029"]) {
      expect(() => forecastRequest(q)).toThrow(CalculationUnavailable);
    }
  });
  it("recalculates from edited birth data and rejects the old chart", () => {
    const req = forecastRequest("Ты ошибся, я родилась 16.11.1993", ["соляр на 2027"]);
    expect(req).toMatchObject({ retry: true, isSolar: true, year: 2027 });
    const first = solarPeriod({ ...profile, birthDate: "1993-05-14" }, req);
    const second = solarPeriod(profile, req);
    const natal = calcNatalChart(...birth);
    expect(() => verifyFreshReturn(first, natal)).toThrow();
    expect(() => verifyFreshReturn(second, natal)).not.toThrow();
    expect(() => solarPeriod({ ...profile, birthTimeUnknown: true }, req)).toThrow();
    expect(isNonChartContext("Венера в Овне")).toBe(false);
  });
  it("distinguishes self from an omitted legacy selection", () => {
    expect(selectSubject(null, 7)).toBeNull();
    expect(selectSubject(undefined, 7)).toBe(7);
    expect(subjectKey(null)).not.toBe(subjectKey(7));
  });
  it("rejects a missing requested layer", () => {
    const layers = { transits: "ok", progressions: "", arc: "", synastry: "" };
    expect(() => requireLayers("натал", null, true, layers)).toThrow();
    expect(() => requireLayers("прогрессии", calcNatalChart(...birth), true, layers)).toThrow();
  });
  it("keeps stellium labels to three planets and passes house rulers on several charts", () => {
    const samples = [
      calcSolarReturn("1993-11-16", "12:00", 51.48, 0, 2027),
      calcSolarReturn("1988-03-02", "08:15", 55.7558, 37.6173, 2026),
      calcSolarReturn("2000-02-29", "21:40", 59.9343, 30.3351, 2027),
    ];
    for (const sample of samples) {
      const text = formatSolarReturnForPrompt(sample);
      expect(text).toContain("Управитель ASC соляра");
      expect(text).toContain("Управители ключевых домов");
      expect(text).toMatch(/Северный Узел: .+\(солярный \d+ дом\)/);
      expect(text).toMatch(/Южный Узел: .+\(солярный \d+ дом\)/);
      expect(text).toContain("солярный");
      for (const pattern of sample.chart.aspectPatterns.filter((item) => item.type === "Стеллиум")) {
        expect(pattern.planets.length).toBeGreaterThanOrEqual(3);
        expect(pattern.planets.some((name) => ["Северный Узел", "Южный Узел", "Хирон", "Лилит"].includes(name))).toBe(false);
      }
    }
  });
  it("overlays natal planets into solar houses and lists solar-to-natal aspects", () => {
    const natal = calcNatalChart("1993-11-16", "07:04", 51.7671248, 55.0978517);
    const solar = calcSolarReturn("1993-11-16", "07:04", 51.7671248, 55.0978517, 2026);
    const relocated = relocateSolarReturn(
      solar.date,
      natal.planets.find((planet) => planet.planet === "Солнце")!.longitude,
      55.7558,
      37.6173,
    );
    const text = formatSolarNatalOverlayForPrompt(relocated, natal);
    expect(text).toContain("=== НАЛОЖЕНИЕ СОЛЯРА НА НАТАЛ ===");
    expect(text).toContain("Солярное Солнце совпадает с натальным Солнцем");
    expect(text).toMatch(/Солнце: натальный 1 дом → солярный 2 дом/);
    expect(text).toMatch(/Луна: натальный 2 дом → солярный 2 дом/);
    expect(text).toMatch(/соляр\.Солнце соединение натал\.Солнце \(0°\)/);
    expect(text).not.toMatch(/соляр\.Солнце соединение натал\.Луна/);
    expect(text).not.toMatch(/соляр\.Солнце соединение натал\.Марс/);
  });
});
