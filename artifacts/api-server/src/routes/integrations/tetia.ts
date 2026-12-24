import { timingSafeEqual, randomUUID } from "crypto";
import { Router, type IRouter, type Request } from "express";
import jwt from "jsonwebtoken";
import { db, usersTable, conversations, messages } from "@workspace/db";
import { eq } from "drizzle-orm";
import { JWT_SECRET } from "../auth.js";
import { logger } from "../../lib/logger.js";
import {
  TetiaIntakeError,
  geocodeBirthCity,
  normalizeTelegramId,
  parseBirthDate,
  parseBirthTime,
} from "../../lib/tetia-intake.js";
import { generateTetiaYearReading } from "../../lib/tetia-year-reading.js";
import { trackTetia } from "../../lib/tetia-visits.js";

const router: IRouter = Router();

function secretsMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function authorized(req: Request): boolean {
  const secret = process.env.BOT_API_SECRET?.trim();
  if (!secret) return false;
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  return secretsMatch(header.slice("Bearer ".length).trim(), secret);
}

function publicAppUrl(req: Request): string {
  const fromEnv =
    process.env.PUBLIC_APP_URL?.trim() || process.env.OAUTH_REDIRECT_BASE_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");
  const protoHeader = req.headers["x-forwarded-proto"];
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host;
  const proto = Array.isArray(protoHeader)
    ? protoHeader[0]
    : (protoHeader?.split(",")[0] ?? req.protocol ?? "https");
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  return `${proto}://${host}`;
}

function signEntryToken(sessionId: string, conversationId: number): string {
  const ttl = process.env.JWT_TTL?.trim() || "7d";
  return jwt.sign(
    { sessionId, purpose: "tetia", conversationId },
    JWT_SECRET,
    { expiresIn: ttl } as jwt.SignOptions,
  );
}

function redirectUrl(req: Request, sessionId: string, conversationId: number): string {
  const token = signEntryToken(sessionId, conversationId);
  return `${publicAppUrl(req)}/?token=${encodeURIComponent(token)}`;
}

function optionalText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^@/, "");
  if (!s) return null;
  return s.slice(0, max);
}

router.post("/tetia-start", async (req, res) => {
  if (!authorized(req)) return void res.status(401).json({ success: false });
  const id = normalizeTelegramId(req.body?.telegram_id);
  if (!id) return void res.status(400).json({ success: false });
  const tag = await trackTetia(id, req.body.tag);
  res.json({ tag });
});

router.post("/tetia-onboarding", async (req, res) => {
  if (!process.env.BOT_API_SECRET?.trim()) {
    res.status(503).json({
      success: false,
      code: "BOT_SECRET_MISSING",
      error: "BOT_API_SECRET не задан",
    });
    return;
  }
  if (!authorized(req)) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", error: "Неверный ключ" });
    return;
  }

  const telegramId = normalizeTelegramId(req.body?.telegram_id);
  const birthDate = parseBirthDate(req.body?.birth_date);
  const birthTime = parseBirthTime(req.body?.birth_time);
  const birthCity = typeof req.body?.birth_city === "string" ? req.body.birth_city.trim() : "";
  if (!telegramId || !birthDate || !birthTime || birthCity.length < 2) {
    res.status(400).json({
      success: false,
      code: "INVALID_INPUT",
      error: "Нужны telegram_id, birth_date, birth_time (или null) и birth_city",
    });
    return;
  }

  try {
    const firstName = optionalText(req.body?.first_name, 80);
    const username = optionalText(req.body?.username, 64);

    const [existing] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.telegramId, telegramId))
      .limit(1);

    if (existing?.introConversationId) {
      await trackTetia(telegramId, req.body.tag, existing.introConversationId);
      res.json({
        success: true,
        redirect_url: redirectUrl(req, existing.sessionId, existing.introConversationId),
      });
      return;
    }

    const place = await geocodeBirthCity(birthCity);

    const now = new Date();
    const profileFields = {
      name: firstName ?? existing?.name ?? null,
      telegramUsername: username ?? existing?.telegramUsername ?? null,
      birthDate,
      birthTime: birthTime.time,
      birthTimeUnknown: birthTime.unknown,
      birthPlace: place.label,
      birthLat: place.lat,
      birthLng: place.lng,
      onboardingDone: true,
      source: "tetia",
      skipIntroPopups: true,
      updatedAt: now,
    };

    let user = existing;
    if (user) {
      const [updated] = await db
        .update(usersTable)
        .set(profileFields)
        .where(eq(usersTable.id, user.id))
        .returning();
      user = updated;
    } else {
      const [created] = await db
        .insert(usersTable)
        .values({
          sessionId: randomUUID(),
          telegramId,
          requestsBalance: 0,
          requestsUsed: 0,
          ...profileFields,
        })
        .returning();
      user = created;
    }

    if (!user) {
      res.status(500).json({ success: false, code: "PROFILE_FAILED", error: "Не удалось сохранить профиль" });
      return;
    }
    const profile = user;

    if (profile.introConversationId) {
      await trackTetia(telegramId, req.body.tag, profile.introConversationId);
      res.json({
        success: true,
        redirect_url: redirectUrl(req, profile.sessionId, profile.introConversationId),
      });
      return;
    }

    const reading = await generateTetiaYearReading(profile);

    const conversationId = await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select({ introConversationId: usersTable.introConversationId })
        .from(usersTable)
        .where(eq(usersTable.id, profile.id))
        .limit(1)
        .for("update");
      if (fresh?.introConversationId) return fresh.introConversationId;

      const [created] = await tx
        .insert(conversations)
        .values({ sessionId: profile.sessionId, title: "2027" })
        .returning();
      if (!created) throw new Error("CONVERSATION_INSERT_FAILED");
      await tx.insert(messages).values({
        conversationId: created.id,
        role: "assistant",
        content: reading,
        messageType: "astro",
      });
      await tx
        .update(usersTable)
        .set({ introConversationId: created.id, updatedAt: new Date() })
        .where(eq(usersTable.id, profile.id));
      return created.id;
    });

    await trackTetia(telegramId, req.body.tag, conversationId);
    res.json({
      success: true,
      redirect_url: redirectUrl(req, profile.sessionId, conversationId),
    });
  } catch (err) {
    if (err instanceof TetiaIntakeError) {
      res.status(err.status).json({ success: false, code: err.code, error: err.message });
      return;
    }
    logger.error({ err }, "tetia-onboarding failed");
    res.status(502).json({
      success: false,
      code: "READING_FAILED",
      error: "Не удалось подготовить разбор. Повторите запрос.",
    });
  }
});

export default router;
