import { Router, type IRouter } from "express";
import { db, usersTable, messages, conversations } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { resolveClaudeModelId } from "@workspace/integrations-anthropic-ai";
import { meteredClaudeMessage } from "../../lib/metered-model.js";
import { recordForecastCacheHit } from "../../lib/model-usage.js";
import { calcNatalChart, calcEphemeris, SWE_AVAILABLE } from "../../lib/astrology.js";
import { editionPrompt, parseEdition, signal, skyCalendar } from "../../lib/feed-edition.js";

const router: IRouter = Router();

/**
 * Дневной прогноз: отдельная переменная или общая с памятью.
 * Дефолт — Haiku 4.5 (alias); старый id `claude-3-5-haiku-20241022` в API часто даёт 404.
 */
const dailyForecastAnthropicModel = resolveClaudeModelId(
  process.env.ANTHROPIC_FORECAST_MODEL?.trim() ||
    process.env.ANTHROPIC_MEMORY_MODEL?.trim() ||
    "claude-haiku-4-5",
);

type Edition = ReturnType<typeof parseEdition> & {
  date: string; basis: string[]; weekBasis: string[];
  moonPhase: { name: string; emoji: string };
};
const cache = new Map<string, Promise<Edition>>();
let cacheDay = "";

// Derive calendar days from existing questions, never from visits or AI messages.
router.get("/feed-days", async (req, res) => {
  const sessionId = (req as typeof req & { sessionId?: string }).sessionId;
  if (!sessionId) { res.sendStatus(401); return; }
  const days = await db.selectDistinct({
    day: sql<string>`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
  }).from(messages).innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(and(eq(conversations.sessionId, sessionId), eq(messages.role, "user")));
  res.set("Cache-Control", "private, no-store").json({
    chatDates: days.map(row => row.day),
    calendar: SWE_AVAILABLE ? skyCalendar(new Date().toISOString().slice(0, 10)) : {},
  });
});

router.get("/daily-forecast", async (req, res) => {
  const sessionId = (req as typeof req & { sessionId?: string }).sessionId;
  if (!sessionId) { res.status(401).json({ error: "Не авторизован" }); return; }

  const today = new Date().toISOString().slice(0, 10);

  res.set("Cache-Control", "private, no-store");
  if (today !== cacheDay) {
    cache.clear();
    cacheDay = today;
  }
  try {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.sessionId, sessionId))
      .limit(1);

    if (!user?.birthDate) {
      res.json({
        date: today,
        text: "Укажи дату рождения в профиле — и я буду каждый день готовить для тебя персональный астрологический прогноз.",
        moonPhase: { name: "", emoji: "🌙" },
      });
      return;
    }

    const key = JSON.stringify([sessionId, user.birthDate, user.birthTime, user.birthTimeUnknown, user.birthLat, user.birthLng]);
    const cached = cache.get(key);
    if (cached) {
      const edition = await cached;
      void recordForecastCacheHit();
      res.json(edition);
      return;
    }
    const natalChart = calcNatalChart(user.birthDate, user.birthTime || null, user.birthLat, user.birthLng);
    const ephem = calcEphemeris(natalChart);
    const unknown = Boolean(user.birthTimeUnknown || !user.birthTime);
    const basis = [`Натальное Солнце: ${natalChart.sunSign}`, signal(ephem, unknown) ?? "Без выделенного аспекта"];
    const weekBasis: string[] = [];
    for (let i = 0; i < 7; i++) {
      const day = i ? calcEphemeris(natalChart, new Date(Date.parse(today) + i * 86400000 + 43200000)) : ephem;
      const aspect = signal(day, unknown);
      if (aspect) weekBasis.push(`${day.date}: ${aspect}`);
    }
    // One generation for both views and optional reactions. No diary data leaves the device.
    const task = meteredClaudeMessage("daily_forecast", {
      model: dailyForecastAnthropicModel,
      max_tokens: 550,
      temperature: 0.7,
      messages: [{ role: "user", content: editionPrompt(today, basis, weekBasis) }],
    }).then(response => {
      const raw = response.content.map(block => block.type === "text" ? block.text : "").join("\n");
      const parsed = parseEdition(raw);
      return {
        ...parsed,
        date: today, basis, weekBasis,
        moonPhase: { name: ephem.moonPhase?.name ?? "", emoji: ephem.moonPhase?.emoji ?? "🌙" },
      };
    });
    cache.set(key, task);
    try {
      res.json(await task);
    } catch (error) {
      if (cache.get(key) === task) cache.delete(key);
      throw error;
    }
  } catch {
    res.status(500).json({ error: "Не удалось получить прогноз" });
  }
});

export default router;
