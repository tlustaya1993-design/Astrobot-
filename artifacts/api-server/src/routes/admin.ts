import { randomUUID } from "crypto";
import { tetiaReportQuery } from "../lib/tetia-visits.js";
import { Router, type IRouter } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, paymentsTable, usersTable, conversations, messages } from "@workspace/db";
import { hasRedis, pingRedis } from "../lib/ai-rate-limit.js";
import { audienceReportQuery, financeReport, type AudienceRow } from "../lib/admin-audience.js";
import { getQuotaSummary } from "../lib/billing-policy.js";
import { getYookassaPayment, createYookassaRefund, YooKassaError } from "../lib/yookassa.js";
import { syncYooKassaPaymentFromProvider } from "../lib/billing-credits.js";
import { createLogicalBackupPayload, gzipLogicalBackup } from "../lib/logical-backup.js";
import { settlePayment, settlePaymentByInternalId } from "../lib/settle-payment.js";
import { safeBuildSystemPrompt } from "./openai/conversations.js";
import { logger } from "../lib/logger.js";
import { readProductEconomics, utcDay } from "../lib/product-economics.js";

const router: IRouter = Router();

function parseAdminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

// The env list can lag behind the address she actually signs in with (Yandex vs the
// original mailbox). Both belong to the owner; a session id alone is still not enough.
const OWNER_ADMIN_EMAILS = [
  "ann-merzlyakov@yandex.ru",
  "ann.merzlyakov@yandex.ru",
  "tlustaya1993@gmail.com",
];

function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return OWNER_ADMIN_EMAILS.includes(normalized) || parseAdminEmails().includes(normalized);
}

function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const normalized = email
    .trim()
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-");
  return normalized || null;
}

async function resolveEffectiveEmail(req: {
  authEmail?: string;
  sessionId?: string;
  authenticated?: boolean;
}): Promise<string | null> {
  // A verified bearer token is required. x-session-id alone must not open the admin.
  if (!req.authenticated || !req.sessionId) {
    logger.warn(
      { authenticated: Boolean(req.authenticated), hasSession: Boolean(req.sessionId), tokenEmail: normalizeEmail(req.authEmail) },
      "admin access denied before lookup",
    );
    return null;
  }
  const tokenEmail = normalizeEmail(req.authEmail);
  const [user] = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(eq(usersTable.sessionId, req.sessionId))
    .limit(1);
  if (!user) return null;
  const storedEmail = normalizeEmail(user.email);
  // The token and the account row can disagree after Yandex login. Either address
  // is enough when it belongs to the owner; the token still has to be real.
  if (tokenEmail && isAdminEmail(tokenEmail)) return tokenEmail;
  if (storedEmail && isAdminEmail(storedEmail)) return storedEmail;
  logger.warn({ tokenEmail, storedEmail }, "admin access denied");
  return null;
}

async function requireAdmin(
  req: { authEmail?: string; sessionId?: string; authenticated?: boolean },
  res: { status: (n: number) => { json: (x: unknown) => void } },
): Promise<boolean> {
  const effectiveEmail = await resolveEffectiveEmail(req);
  if (!isAdminEmail(effectiveEmail)) {
    res.status(403).json({ error: "Доступ только для администратора" });
    return false;
  }
  return true;
}

type ServiceStatus = "ok" | "degraded" | "error";

interface ServiceCheck {
  id: string;
  name: string;
  status: ServiceStatus;
  message: string;
}

router.get("/status", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const checks: ServiceCheck[] = [];

  // 1. Database — real query
  try {
    await db.execute(sql`SELECT 1`);
    checks.push({ id: "db", name: "База данных", status: "ok", message: "Работает нормально" });
  } catch {
    checks.push({ id: "db", name: "База данных", status: "error", message: "Нет связи — данные недоступны" });
  }

  // 2. Claude via OpenRouter (preferred) or direct Anthropic
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const hasAnthropicKey = Boolean(
    process.env.ANTHROPIC_API_KEY?.trim() || process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY?.trim(),
  );
  const hasClaudeKey = hasOpenRouter || hasAnthropicKey;
  checks.push({
    id: "ai",
    name: hasOpenRouter ? "Claude (OpenRouter)" : "Anthropic AI",
    status: hasClaudeKey ? "ok" : "error",
    message: hasOpenRouter
      ? "OPENROUTER_API_KEY настроен, чат через OpenRouter"
      : hasAnthropicKey
        ? "API-ключ Anthropic настроен, чат работает"
        : "Ключ API не найден — задайте OPENROUTER_API_KEY",
  });

  // 3. YooKassa payments
  const hasYookassa = Boolean(process.env.YOOKASSA_SHOP_ID?.trim() && process.env.YOOKASSA_SECRET_KEY?.trim());
  checks.push({
    id: "payments",
    name: "ЮKassa (платежи)",
    status: hasYookassa ? "ok" : "error",
    message: hasYookassa ? "Приём платежей работает" : "Ключи не найдены — платежи недоступны",
  });

  // 4. Redis / Upstash (optional — used for AI rate limiting)
  let redisStatus: ServiceStatus;
  let redisMessage: string;
  if (!hasRedis()) {
    redisStatus = "degraded";
    redisMessage = "Не настроен — rate limit работает только в памяти процесса";
  } else {
    const redisOk = await pingRedis();
    if (redisOk) {
      redisStatus = "ok";
      redisMessage = "Подключён, rate limit работает";
    } else {
      redisStatus = "error";
      redisMessage = "Ключи есть, но соединение не прошло — rate limit работает только в памяти";
    }
  }
  checks.push({ id: "redis", name: "Redis (rate-limit)", status: redisStatus, message: redisMessage });

  // 5. Telegram alerts (optional)
  const hasTelegram = Boolean(
    process.env.TELEGRAM_ADMIN_BOT_TOKEN?.trim() && process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()
  );
  checks.push({
    id: "telegram",
    name: "Telegram-уведомления",
    status: hasTelegram ? "ok" : "degraded",
    message: hasTelegram ? "Уведомления о сбоях приходят" : "Не настроены — сбои приходят молча",
  });

  // 6. Cloudflare R2 (скриншоты поддержки). Диагностика по каждой переменной
  // без раскрытия секретов: только set/MISSING и длина значения.
  const r2Vars: Record<string, string | undefined> = {
    CLOUDFLARE_ACCESS_KEY_ID: process.env.CLOUDFLARE_ACCESS_KEY_ID,
    CLOUDFLARE_SECRET_ACCESS_KEY: process.env.CLOUDFLARE_SECRET_ACCESS_KEY,
    CLOUDFLARE_ENDPOINT: process.env.CLOUDFLARE_ENDPOINT,
    CLOUDFLARE_BUCKET_NAME: process.env.CLOUDFLARE_BUCKET_NAME,
  };
  const r2Detail = Object.entries(r2Vars)
    .map(([name, raw]) => {
      const trimmed = raw?.trim() ?? "";
      const short = name.replace("CLOUDFLARE_", "");
      return trimmed ? `${short}=set(${trimmed.length})` : `${short}=MISSING`;
    })
    .join(", ");
  const r2Missing = Object.values(r2Vars).filter((v) => !v?.trim()).length;
  const hasR2 = r2Missing === 0;
  checks.push({
    id: "r2",
    name: "Cloudflare R2 (скриншоты)",
    status: hasR2 ? "ok" : "degraded",
    message: hasR2
      ? `Все переменные заданы: ${r2Detail}`
      : `Не хватает ${r2Missing} из 4 переменных: ${r2Detail}`,
  });

  const hasError = checks.some((c) => c.status === "error");
  const hasDegraded = checks.some((c) => c.status === "degraded");
  const overall: ServiceStatus = hasError ? "error" : hasDegraded ? "degraded" : "ok";

  res.json({ ok: true, overall, checks });
});

router.get("/economics", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const from = utcDay(req.query.from);
  const through = utcDay(req.query.through);
  if (!from || !through || from > through || through.getTime() > Date.now()) {
    res.status(400).json({ error: "Укажите корректный период не позднее сегодняшнего дня." });
    return;
  }
  res.set("Cache-Control", "no-store");
  res.json(await readProductEconomics(from, through, parseAdminEmails()));
});

router.get("/finance", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const fromRaw = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const toRaw = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const from = fromRaw ? new Date(fromRaw) : null;
  const to = toRaw ? new Date(toRaw) : null;
  if ((from && !Number.isFinite(from.getTime())) || (to && !Number.isFinite(to.getTime())) || (from && to && from > to)) {
    res.status(400).json({ error: "Некорректный период" });
    return;
  }

  const { rows } = await db.execute<AudienceRow>(audienceReportQuery(parseAdminEmails(), from, to));
  res.set("Cache-Control", "no-store");
  const visits = await db.execute(tetiaReportQuery(parseAdminEmails(), from, to))
    .catch(() => null);
  res.json({ ok: true, ...financeReport(rows), tetiaVisits: visits?.rows });
});

function startOfMoscowDay(now = new Date()): Date {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${day}T00:00:00+03:00`);
}

type ActivationFunnel = {
  periodDays: number | null;
  newProfiles: number;
  withConsent: number;
  onboardingDone: number;
  firstQuestion: number;
  savedAnswer: number;
};

function asCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function firstExecuteRow(result: unknown): Record<string, unknown> {
  if (result && typeof result === "object" && "rows" in result) {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows) && rows[0] && typeof rows[0] === "object") {
      return rows[0] as Record<string, unknown>;
    }
  }
  if (Array.isArray(result) && result[0] && typeof result[0] === "object") {
    return result[0] as Record<string, unknown>;
  }
  return {};
}

async function loadActivationFunnel(since: Date | null, periodDays: number | null): Promise<ActivationFunnel> {
  const adminEmails = parseAdminEmails();
  const adminFilter = adminEmails.length > 0
    ? sql`AND (u.email IS NULL OR lower(u.email) NOT IN (${sql.join(adminEmails.map((e) => sql`${e}`), sql`, `)}))`
    : sql``;
  const sinceFilter = since ? sql`AND u.created_at >= ${since}` : sql``;

  const result = await db.execute(sql`
    WITH cohort AS (
      SELECT u.id, u.session_id, u.consent_accepted_at, u.onboarding_done
      FROM users u
      WHERE u.is_test = false
        AND (u.source IS NULL OR u.source <> 'tetia')
        ${adminFilter}
        ${sinceFilter}
    )
    SELECT
      cast(count(*) as int) AS new_profiles,
      cast(count(*) FILTER (WHERE consent_accepted_at IS NOT NULL) as int) AS with_consent,
      cast(count(*) FILTER (WHERE onboarding_done = true) as int) AS onboarding_done,
      cast(count(*) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM conversations c
          JOIN messages m ON m.conversation_id = c.id
          WHERE c.session_id = cohort.session_id
            AND m.role = 'user'
        )
      ) as int) AS first_question,
      cast(count(*) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM conversations c
          JOIN messages um ON um.conversation_id = c.id AND um.role = 'user'
          JOIN messages am ON am.conversation_id = c.id
            AND am.role = 'assistant'
            AND (am.created_at > um.created_at OR (am.created_at = um.created_at AND am.id > um.id))
          WHERE c.session_id = cohort.session_id
        )
      ) as int) AS saved_answer
    FROM cohort
  `);

  const row = firstExecuteRow(result);
  return {
    periodDays,
    newProfiles: asCount(row.new_profiles),
    withConsent: asCount(row.with_consent),
    onboardingDone: asCount(row.onboarding_done),
    firstQuestion: asCount(row.first_question),
    savedAnswer: asCount(row.saved_answer),
  };
}

router.get("/metrics", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const now = new Date();
  const startOfToday = startOfMoscowDay(now);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const adminEmails = parseAdminEmails();
  // Exclude admin accounts from all user metrics
  const notAdmin = adminEmails.length > 0
    ? sql`(${usersTable.email} IS NULL OR lower(${usersTable.email}) NOT IN (${sql.join(adminEmails.map((e) => sql`${e}`), sql`, `)}))`
    : sql`true`;

  // Registered = has email, not test, not an admin account
  const [{ registered }] = await db
    .select({ registered: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(sql`${usersTable.email} IS NOT NULL`, sql`${usersTable.isTest} = false`, notAdmin));

  // Onboarded guests = completed onboarding (name + birth data) but never registered
  // When an anonymous user registers, email is added to the same row — so this stays clean
  const [{ onboardedGuests }] = await db
    .select({ onboardedGuests: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(
      sql`${usersTable.email} IS NULL`,
      sql`${usersTable.onboardingDone} = true`,
      sql`${usersTable.isTest} = false`,
    ));

  // Active guests = no email, used the chat, but did NOT complete onboarding
  const [{ activeGuests }] = await db
    .select({ activeGuests: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(
      sql`${usersTable.email} IS NULL`,
      sql`${usersTable.onboardingDone} = false`,
      sql`${usersTable.requestsUsed} > 0`,
      sql`${usersTable.isTest} = false`,
    ));

  // Empty sessions = no email, no onboarding, zero activity
  const [{ emptySessions }] = await db
    .select({ emptySessions: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(
      sql`${usersTable.email} IS NULL`,
      sql`${usersTable.onboardingDone} = false`,
      sql`${usersTable.requestsUsed} = 0`,
      sql`${usersTable.isTest} = false`,
    ));

  // Explicitly marked test sessions
  const [{ testSessions }] = await db
    .select({ testSessions: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(sql`${usersTable.isTest} = true`);

  // Onboarding → Registration conversion
  // Total who completed onboarding (registered or not), excluding test/admin
  const [{ onboardingTotal }] = await db
    .select({ onboardingTotal: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(sql`${usersTable.onboardingDone} = true`, sql`${usersTable.isTest} = false`, notAdmin));

  // Of those, how many also registered (email present in same row)
  const [{ onboardingRegistered }] = await db
    .select({ onboardingRegistered: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(
      sql`${usersTable.onboardingDone} = true`,
      sql`${usersTable.email} IS NOT NULL`,
      sql`${usersTable.isTest} = false`,
      notAdmin,
    ));

  const onboardingConversion = onboardingTotal > 0 ? onboardingRegistered / onboardingTotal : 0;

  // DAU / WAU — registered real users only (most reliable signal, unaffected by anonymous noise)
  const [{ dau }] = await db
    .select({ dau: sql<number>`cast(count(distinct ${conversations.sessionId}) as int)` })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(usersTable, eq(usersTable.sessionId, conversations.sessionId))
    .where(and(
      sql`${messages.createdAt} >= ${startOfToday}`,
      sql`${usersTable.email} IS NOT NULL`,
      sql`${usersTable.isTest} = false`,
      notAdmin,
    ));

  const [{ wau }] = await db
    .select({ wau: sql<number>`cast(count(distinct ${conversations.sessionId}) as int)` })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(usersTable, eq(usersTable.sessionId, conversations.sessionId))
    .where(and(
      sql`${messages.createdAt} >= ${sevenDaysAgo}`,
      sql`${usersTable.email} IS NOT NULL`,
      sql`${usersTable.isTest} = false`,
      notAdmin,
    ));

  const dauShare = registered > 0 ? dau / registered : 0;
  const wauShare = registered > 0 ? wau / registered : 0;
  const [activationFunnel7d, activationFunnelAll] = await Promise.all([
    loadActivationFunnel(sevenDaysAgo, 7),
    loadActivationFunnel(null, null),
  ]);

  const realToday = and(
    sql`${usersTable.isTest} = false`,
    notAdmin,
    sql`${usersTable.createdAt} >= ${startOfToday}`,
  );

  const [{ todayArrived }] = await db
    .select({ todayArrived: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(realToday, sql`${usersTable.consentAcceptedAt} IS NOT NULL`));

  const [{ todayOnboarded }] = await db
    .select({ todayOnboarded: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(realToday, sql`${usersTable.onboardingDone} = true`));

  const [{ todayRegistered }] = await db
    .select({ todayRegistered: sql<number>`cast(count(*) as int)` })
    .from(usersTable)
    .where(and(realToday, sql`${usersTable.email} IS NOT NULL`));

  const [{ todayChatted }] = await db
    .select({ todayChatted: sql<number>`cast(count(distinct ${usersTable.id}) as int)` })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .innerJoin(usersTable, eq(usersTable.sessionId, conversations.sessionId))
    .where(and(
      sql`${messages.createdAt} >= ${startOfToday}`,
      sql`${messages.role} = 'user'`,
      sql`${usersTable.isTest} = false`,
      notAdmin,
    ));

  const [paidRow] = await db
    .select({
      todayPaid: sql<number>`cast(count(distinct ${paymentsTable.sessionId}) as int)`,
      todayRevenue: sql<string>`coalesce(sum(cast(${paymentsTable.amountRub} as numeric)), 0)`,
    })
    .from(paymentsTable)
    .innerJoin(usersTable, eq(usersTable.sessionId, paymentsTable.sessionId))
    .where(and(
      sql`${paymentsTable.creditsAppliedAt} >= ${startOfToday}`,
      sql`${paymentsTable.refundedAt} IS NULL`,
      sql`${usersTable.isTest} = false`,
      notAdmin,
    ));

  res.json({
    ok: true,
    registered,
    onboardedGuests,
    activeGuests,
    emptySessions,
    testSessions,
    onboardingTotal,
    onboardingRegistered,
    onboardingConversion,
    dau,
    wau,
    dauShare,
    wauShare,
    todayArrived,
    todayOnboarded,
    todayRegistered,
    todayChatted,
    todayPaid: paidRow?.todayPaid ?? 0,
    todayRevenue: parseFloat(paidRow?.todayRevenue ?? "0"),
    activationFunnel7d,
    activationFunnelAll,
  });
});

router.get("/me", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  res.json({ ok: true, email: await resolveEffectiveEmail(req) });
});

router.get("/users", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const rawEmail = typeof req.query.email === "string" ? req.query.email : "";
  const email = rawEmail.trim().toLowerCase();
  if (!email) {
    res.status(400).json({ error: "email обязателен" });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${email}`)
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const payments = await db
    .select()
    .from(paymentsTable)
    .where(eq(paymentsTable.sessionId, user.sessionId))
    .orderBy(sql`${paymentsTable.createdAt} DESC`)
    .limit(20);

  const used = Math.max(0, user.requestsUsed ?? 0);
  const balance = Math.max(0, user.requestsBalance ?? 0);

  res.json({
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      sessionId: user.sessionId,
      requestsUsed: used,
      requestsBalance: balance,
      ...getQuotaSummary(user),
      updatedAt: user.updatedAt,
    },
    payments,
  });
});

router.post("/users/grant-credits", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const credits = Number(req.body?.credits);
  if (!email || !Number.isInteger(credits) || credits <= 0 || credits > 10000) {
    res.status(400).json({ error: "Передайте email и корректное число credits (1..10000)" });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${email}`)
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const [updated] = await db
    .update(usersTable)
    .set({
      requestsBalance: sql`${usersTable.requestsBalance} + ${credits}`,
      updatedAt: new Date(),
    })
    .where(eq(usersTable.id, user.id))
    .returning({
      id: usersTable.id,
      email: usersTable.email,
      sessionId: usersTable.sessionId,
      requestsUsed: usersTable.requestsUsed,
      requestsBalance: usersTable.requestsBalance,
      updatedAt: usersTable.updatedAt,
    });

  res.json({ ok: true, user: updated, granted: credits });
});

router.post("/users/reconcile", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!email) {
    res.status(400).json({ error: "email обязателен" });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${email}`)
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "Пользователь не найден" });
    return;
  }

  const recentPayments = await db
    .select()
    .from(paymentsTable)
    .where(and(eq(paymentsTable.sessionId, user.sessionId), eq(paymentsTable.provider, "yookassa")))
    .orderBy(sql`${paymentsTable.createdAt} DESC`)
    .limit(5);

  let applied = 0;
  for (const payment of recentPayments) {
    if (
      payment.providerPaymentId &&
      (!payment.webhookVerified || payment.status !== "succeeded")
    ) {
      try {
        await syncYooKassaPaymentFromProvider(payment, "admin");
      } catch {
        // ignore provider sync errors; operator can retry
      }
    }

    if (payment.providerPaymentId) {
      try {
        let status = payment.status;
        if (status !== "succeeded") {
          const providerPayment = await getYookassaPayment(payment.providerPaymentId);
          if (providerPayment?.status) {
            status = providerPayment.status;
          }
        }
        applied += (
          await settlePayment(payment.providerPaymentId, {
            status,
            metadata: payment.metadata,
          })
        ).applied;
        continue;
      } catch {
        // fall through to internal id settlement
      }
    }

    applied += (await settlePaymentByInternalId(payment.id)).applied;
  }

  const [updatedUser] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      sessionId: usersTable.sessionId,
      requestsUsed: usersTable.requestsUsed,
      requestsBalance: usersTable.requestsBalance,
      updatedAt: usersTable.updatedAt,
    })
    .from(usersTable)
    .where(eq(usersTable.id, user.id))
    .limit(1);

  res.json({ ok: true, applied, user: updatedUser });
});

router.post("/payments/refund", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const providerPaymentId = typeof req.body?.providerPaymentId === "string"
    ? req.body.providerPaymentId.trim()
    : "";
  if (!providerPaymentId) {
    res.status(400).json({ error: "providerPaymentId обязателен" });
    return;
  }

  const [payment] = await db
    .select()
    .from(paymentsTable)
    .where(and(
      eq(paymentsTable.provider, "yookassa"),
      eq(paymentsTable.providerPaymentId, providerPaymentId),
    ))
    .limit(1);

  if (!payment) {
    res.status(404).json({ error: "Платёж не найден" });
    return;
  }
  if (payment.status === "refunded") {
    res.status(409).json({ error: "Платёж уже возвращён" });
    return;
  }
  if (payment.status !== "succeeded") {
    res.status(409).json({ error: "Возврат возможен только для успешных платежей" });
    return;
  }

  let refundId: string;
  try {
    const refund = await createYookassaRefund(
      providerPaymentId,
      { value: payment.amountRub, currency: payment.currency },
      { idempotenceKey: randomUUID() },
    );
    refundId = refund.id;
  } catch (err) {
    const msg = err instanceof YooKassaError
      ? `Ошибка ЮKassa: ${err.message}`
      : "Не удалось выполнить возврат через ЮKassa";
    res.status(502).json({ error: msg });
    return;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(paymentsTable)
      .set({
        status: "refunded",
        providerRefundId: refundId,
        refundedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(paymentsTable.id, payment.id));

    // Списываем кредиты — не уходим в минус
    await tx
      .update(usersTable)
      .set({
        requestsBalance: sql`GREATEST(0, ${usersTable.requestsBalance} - ${payment.creditsGranted})`,
        updatedAt: new Date(),
      })
      .where(eq(usersTable.sessionId, payment.sessionId));
  });

  const [updatedUser] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      requestsBalance: usersTable.requestsBalance,
    })
    .from(usersTable)
    .where(eq(usersTable.sessionId, payment.sessionId))
    .limit(1);

  res.json({ ok: true, refundId, user: updatedUser });
});

router.get("/prompt", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const prompt = safeBuildSystemPrompt(null, null, [], false);
  res.json({ ok: true, prompt });
});

router.get("/export/emails", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;

  const adminEmails = parseAdminEmails();
  const conditions = [sql`${usersTable.email} is not null`];
  if (adminEmails.length > 0) {
    conditions.push(sql`lower(${usersTable.email}) not in (${sql.join(adminEmails.map(e => sql`${e}`), sql`, `)})`);
  }

  const rows = await db
    .select({
      email: usersTable.email,
      createdAt: usersTable.createdAt,
      requestsUsed: usersTable.requestsUsed,
      requestsBalance: usersTable.requestsBalance,
    })
    .from(usersTable)
    .where(and(...conditions as [ReturnType<typeof eq>]))
    .orderBy(sql`${usersTable.createdAt} DESC`);

  const lines = [
    "email,registered_at,requests_used,requests_balance",
    ...rows.map(r =>
      `${r.email},${r.createdAt?.toISOString() ?? ""},${r.requestsUsed ?? 0},${r.requestsBalance ?? 0}`
    ),
  ];

  const today = new Date().toISOString().slice(0, 10);
  res
    .header("Content-Type", "text/csv; charset=utf-8")
    .header("Content-Disposition", `attachment; filename="users-${today}.csv"`)
    .header("Cache-Control", "no-store")
    .send("﻿" + lines.join("\r\n")); // BOM для Excel
});

/** Full logical backup (users/chats/payments) as JSON.GZ — download and store off Railway. */
router.get("/backup/download", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!pool) {
    res.status(503).json({ error: "База данных не настроена" });
    return;
  }

  try {
    const payload = await createLogicalBackupPayload(pool);
    const gzipped = gzipLogicalBackup(payload);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    res
      .status(200)
      .header("Content-Type", "application/gzip")
      .header("Content-Disposition", `attachment; filename="astrobot-backup-${stamp}.json.gz"`)
      .header("Cache-Control", "no-store")
      .header("X-Astrobot-Backup-Counts", JSON.stringify(payload.counts))
      .send(gzipped);
  } catch (err) {
    res.status(500).json({
      error: "Не удалось создать бэкап",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
});

/** Scheduler status (daily offsite R2 backups). */
router.get("/backup/status", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const { getLogicalBackupSchedulerStatus } = await import("../lib/logical-backup-scheduler.js");
  res.json(getLogicalBackupSchedulerStatus());
});

/** Force one logical backup upload to R2 now. */
router.post("/backup/run", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!pool) {
    res.status(503).json({ error: "База данных не настроена" });
    return;
  }
  const { runLogicalBackupOnce } = await import("../lib/logical-backup-scheduler.js");
  const result = await runLogicalBackupOnce(pool);
  res.status(result.ok ? 200 : 500).json(result);
});

/**
 * Restore latest object-storage backup into current DATABASE_URL.
 * Requires confirm=RESTORE body field.
 */
router.post("/backup/restore-latest", async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  if (!pool) {
    res.status(503).json({ error: "База данных не настроена" });
    return;
  }
  const confirm = String((req.body as { confirm?: string } | undefined)?.confirm || "");
  if (confirm !== "RESTORE") {
    res.status(400).json({ error: "Передайте { confirm: \"RESTORE\" }" });
    return;
  }
  const { restoreLatestLogicalBackup } = await import("../lib/logical-backup-restore.js");
  const result = await restoreLatestLogicalBackup(pool);
  res.status(result.ok ? 200 : 500).json(result);
});

export default router;

