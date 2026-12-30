import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import type { IRouter, Request, Response } from "express";
import {
  conversations, messages, requestLedgerTable, db, ensureBootstrapSchema, pool, runDbMigrations, usersTable,
} from "@workspace/db";
import billing from "../../routes/billing.js";
import admin from "../../routes/admin.js";
import users from "../../routes/users.js";
import tetia from "../../routes/integrations/tetia.js";
import { ensureYearReadingFootnote } from "../tetia-intake.js";
import { tetiaReportQuery } from "../tetia-visits.js";
import { canAffordRequest, getQuotaSummary } from "../billing-policy.js";
import { requestContext } from "../chat-context.js";
import { reconcilePending, renewMessageLease, RequestConflict, commitMessageSend, compensateMessageCharge, InsufficientBalanceError } from "../billing-ledger.js";
import { mergeAnonymousSessionInto } from "../merge-anonymous-session.js";
import { restorePayload } from "../logical-backup-restore.js";

vi.hoisted(() => {
  vi.stubEnv("FREE_REQUESTS_QUOTA", "7");
  vi.stubEnv("BOT_API_SECRET", "local-test");
  vi.stubEnv("ADMIN_EMAILS", "admin@example.org");
  vi.stubEnv("UNLIMITED_REQUEST_EMAILS", "unlimited@example.org");
});
vi.mock("@workspace/db", async (importOriginal) => {
  const schema = await importOriginal<typeof import("@workspace/db")>();
  const client = new PGlite({ extensions: { pgcrypto } });
  return { ...schema, pool: client, db: drizzle(client) };
});
vi.mock("../../routes/auth.js", () => ({ JWT_SECRET: "local-test" }));
vi.mock("../../routes/openai/conversations.js", () => ({ safeBuildSystemPrompt: vi.fn() }));
vi.mock("../ai-rate-limit.js", () => ({ hasRedis: false, pingRedis: vi.fn() }));
vi.mock("../tetia-intake.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../tetia-intake.js")>(),
  geocodeBirthCity: async () => ({ label: "Москва", lat: 55.75, lng: 37.62 }),
}));
vi.mock("../tetia-year-reading.js", () => ({ generateTetiaYearReading: async () => "2027" }));

// Exercise Express handlers directly, without a listening server or any external services.
function request(router: IRouter, url: string, sessionId: string, body?: object) {
  return new Promise<unknown>((resolve, reject) => {
    const req = {
      method: body ? "POST" : "GET", url, sessionId, body,
      headers: { authorization: "Bearer local-test", host: "example.org" },
      ...(router === admin && { authenticated: true, authEmail: "admin@example.org", query: { email: "web@example.org" } }),
    } as unknown as Request;
    const res = { json: resolve, status: () => res } as unknown as Response;
    router(req, res, reject);
  });
}

async function profile(sessionId: string) {
  const [row] = await db.select().from(usersTable).where(eq(usersTable.sessionId, sessionId));
  return row;
}

beforeAll(async () => {
  if (!(pool instanceof PGlite)) throw new Error("Quota tests require an isolated PGlite instance");
  await ensureBootstrapSchema(pool!);
  // Recreate the previous schema after checking that bootstrap provided the column.
  await pool!.query("ALTER TABLE users DROP COLUMN free_requests_limit");
  await pool!.query("INSERT INTO users (session_id, requests_used, requests_balance) VALUES ('old', 4, 12)");
  await pool!.query(`INSERT INTO conversations (session_id, title) VALUES ('old-tetia', '2027')`);
  await pool!.query(`INSERT INTO users (session_id, source, intro_conversation_id, requests_used, requests_balance)
    SELECT session_id, 'tetia', id, 1, 8 FROM conversations WHERE session_id = 'old-tetia'`);
  await pool!.query(`INSERT INTO messages (conversation_id, role, content)
    SELECT id, 'assistant', 'Доступны 5 бесплатных запросов.' FROM conversations WHERE session_id = 'old-tetia'`);
  await runDbMigrations(pool!);
}, 30_000);

afterAll(async () => {
  await (pool as unknown as PGlite).close();
  vi.unstubAllEnvs();
});

describe("profile-specific free units", () => {
  it("corrects the legacy Tetia quota and saved note without resetting usage or payments", async () => {
    const owner = await profile("old-tetia");
    expect(owner).toMatchObject({ freeRequestsLimit: 3, requestsUsed: 1, requestsBalance: 8 });
    expect(getQuotaSummary(owner).freeRemaining).toBe(2);
    const note = await pool!.query("SELECT content FROM messages WHERE conversation_id = $1", [owner.introConversationId]);
    expect(note.rows[0].content).toBe("Доступны 3 бесплатных запроса.");
  });
  it("keeps old usage, paid balance and configured allowance through migration", async () => {
    const old = await profile("old");
    expect(old).toMatchObject({ freeRequestsLimit: null, requestsUsed: 4, requestsBalance: 12 });
    for (const response of [await request(users, "/me", "old"), await request(billing, "/credits", "old")]) {
      expect(response).toMatchObject({ freeLimit: 7, freeRemaining: 3, remaining: 15 });
    }
  });

  it("reports three before and after lazy web creation, without adding paid credits", async () => {
    const expected = { freeLimit: 3, freeRemaining: 3, remaining: 3 };
    expect(await request(billing, "/credits", "web")).toMatchObject(expected);
    expect(await request(users, "/me", "web")).toMatchObject(expected);
    expect(await profile("web")).toMatchObject({ freeRequestsLimit: 3, requestsBalance: 0 });
    expect(await request(billing, "/credits", "web")).toMatchObject(expected);
  });

  it("reports the same free limit and remaining units to admins", async () => {
    await db.insert(usersTable).values([
      { sessionId: "admin", email: "admin@example.org" },
      { sessionId: "web-target", email: "web@example.org", requestsUsed: 2, requestsBalance: 6 },
    ]);
    expect(await request(admin, "/users", "admin")).toMatchObject({
      user: { freeLimit: 3, freeRemaining: 1, remaining: 7 },
    });
  });

  it("keeps unlimited access after exhausting the web allowance", async () => {
    const email = "unlimited@example.org";
    await db.insert(usersTable).values({ sessionId: "unlimited", email, requestsUsed: 10 });
    expect(canAffordRequest(10, 0, 3, email, 3)).toBe(true);
    expect(await request(users, "/me", "unlimited")).toMatchObject({
      isUnlimited: true, remaining: Number.MAX_SAFE_INTEGER,
    });
  });

  it.each([1, 2, 3])("applies the same %i-unit boundary before and inside the locked charge", async (cost) => {
    const sessionId = `cost-${cost}`;
    const [conversation] = await db.insert(conversations).values({ sessionId, title: "test" }).returning();
    const send = (requestCost: number) => commitMessageSend({
      sessionId, requestCost, conversationId: conversation.id, content: "test",
    });
    // The ledger itself can be the first writer for this profile.
    expect(await send(cost)).toMatchObject({ freeUnits: cost, paidUnits: 0 });
    const owner = await profile(sessionId);
    expect(getQuotaSummary(owner).freeRemaining).toBe(3 - cost);
    expect(canAffordRequest(cost, 0, 4 - cost, null, owner.freeRequestsLimit)).toBe(false);
    await expect(send(4 - cost)).rejects.toBeInstanceOf(InsufficientBalanceError);
    if (cost < 3) await send(3 - cost);
    await expect(send(1)).rejects.toBeInstanceOf(InsufficientBalanceError);
    expect(await profile(sessionId)).toMatchObject({ requestsUsed: 3, requestsBalance: 0 });
  });

  it("charges only the paid shortfall and refunds the exact split", async () => {
    const sessionId = "mixed";
    await db.insert(usersTable).values({ sessionId, requestsUsed: 2, requestsBalance: 11 });
    const [conversation] = await db.insert(conversations).values({ sessionId, title: "test" }).returning();
    const charge = await commitMessageSend({ sessionId, requestCost: 3, conversationId: conversation.id, content: "test" });
    expect(charge).toMatchObject({ freeUnits: 1, paidUnits: 2 });
    expect(await profile(sessionId)).toMatchObject({ requestsBalance: 9, requestsUsed: 5 });
    expect(await compensateMessageCharge(charge, sessionId, "test")).toBe(true);
    expect(await profile(sessionId)).toMatchObject({ requestsBalance: 11, requestsUsed: 2, freeRequestsLimit: 3 });
  });

  it.each([null, 3])("preserves destination quota %s and carries usage and paid credits only once", async (limit) => {
    const sessionId = `dest-${limit}`;
    const guest = `guest-${limit}`;
    await db.insert(usersTable).values([
      { sessionId, freeRequestsLimit: limit, requestsUsed: 2, requestsBalance: 10 },
      { sessionId: guest, freeRequestsLimit: limit === null ? 3 : null, requestsUsed: 1, requestsBalance: 4 },
    ]);
    expect(await mergeAnonymousSessionInto(sessionId, guest)).toBe(true);
    expect(await mergeAnonymousSessionInto(sessionId, guest)).toBe(false);
    const owner = await profile(sessionId);
    expect(owner).toMatchObject({ freeRequestsLimit: limit, requestsUsed: 3, requestsBalance: 14 });
    expect(getQuotaSummary(owner).freeRemaining).toBe(limit === null ? 4 : 0);
  });

  it("uses the new web quota for Tetia without resetting usage on repeat intake", async () => {
    const note = ensureYearReadingFootnote("2027");
    expect(note).toContain("3 бесплатных запроса");
    expect(ensureYearReadingFootnote(note)).toBe(note);
    const payload = { telegram_id: "42", birth_date: "1991-03-14", birth_time: null, birth_city: "Москва" };
    expect(await request(tetia, "/tetia-onboarding", "", payload)).toMatchObject({ success: true });
    const [owner] = await db.select().from(usersTable).where(eq(usersTable.telegramId, "42"));
    expect(owner).toMatchObject({ source: "tetia", freeRequestsLimit: 3, requestsBalance: 0 });
    const charge = await commitMessageSend({
      sessionId: owner.sessionId, conversationId: owner.introConversationId!, requestCost: 3, content: "test",
    });
    expect(charge.paidUnits).toBe(0);
    await request(tetia, "/tetia-onboarding", "", payload);
    expect(await request(users, "/me", owner.sessionId)).toMatchObject({ freeLimit: 3, freeRemaining: 0 });
  });

  it("counts unique first starts, manual sources and net paid orders by campaign", async () => {
    const start = (id: string, tag: string) => request(tetia, "/tetia-start", "", {telegram_id: id, tag});
    expect(await start("801","bad tag")).toEqual({tag:"direct"});
    expect(await start("801","tt_manual")).toEqual({tag:"tt_manual"});
    expect(await start("802","yt_slo2027")).toEqual({tag:"yt_slo2027"});
    expect(await start("802","ig_other")).toEqual({tag:"yt_slo2027"});
    const data = {telegram_id:"802", birth_date:"1991-03-14", birth_time:null, birth_city:"Москва"};
    await request(tetia,"/tetia-onboarding","",data);
    await request(tetia,"/tetia-onboarding","",data);
    await pool!.query("UPDATE tetia_visits SET opened_at=now() WHERE tag='yt_slo2027'");
    await pool!.query(`INSERT INTO payments(session_id,provider_payment_id,app_payment_id,package_code,credits_granted,amount_rub,status,refunded_at)
      SELECT session_id, 'visit'||n, 'app'||n,'test',1,'150',
        CASE WHEN n=4 THEN 'pending' ELSE 'succeeded' END, CASE WHEN n=3 THEN now() END
      FROM users CROSS JOIN generate_series(1,4) n WHERE telegram_id='802'`);
    const {rows} = await db.execute(tetiaReportQuery(["admin@example.org"],new Date(0),new Date(Date.now()+60000)));
    expect(rows).toContainEqual({tag:"yt_slo2027",starts:1,issued:1,opened:1,buyers:1,revenue:300});
    expect(rows).toContainEqual({tag:"tt_manual",starts:1,issued:0,opened:0,buyers:0,revenue:0});
  });

  it("restores legacy and web cohorts without overriding an existing profile", async () => {
    await restorePayload(pool as unknown as Parameters<typeof restorePayload>[0], {
      format: "astrobot-logical-v1", createdAt: new Date().toISOString(), counts: {},
      tables: { users: [
        { session_id: "restored-old", requests_balance: 6, requests_used: 1 },
        { session_id: "restored-web", free_requests_limit: 3, requests_used: 2 },
        { session_id: "old", free_requests_limit: 3 },
      ], conversations: [{id:901,session_id:"restored-old",title:"restore-context"}],
      messages: [
        {conversation_id:901,role:"user",content:"legacy"},
        {conversation_id:901,role:"assistant",content:"restored scoped",chat_context:{subject:"subject:self",method:"solar",year:2027,status:"complete"}},
      ] },
    });
    const [restored] = await db.select().from(messages).where(eq(messages.content, "restored scoped"));
    expect(restored.chatContext).toMatchObject({subject:"subject:self",year:2027,status:"complete"});
    expect(getQuotaSummary(await profile("restored-old"))).toMatchObject({ freeLimit: 7, remaining: 12 });
    expect(getQuotaSummary(await profile("restored-web"))).toMatchObject({ freeLimit: 3, remaining: 1 });
    expect(await profile("old")).toMatchObject({ freeRequestsLimit: null, requestsUsed: 4, requestsBalance: 12 });
  });
});

describe("durable chat settlement", () => {
  async function begin(sessionId: string, used: number, unlimited = false) {
    await db.insert(usersTable).values({
      sessionId, requestsUsed: used, requestsBalance: 8,
      email: unlimited ? "UNLIMITED@example.org" : null,
    });
    const [conv] = await db.insert(conversations).values({ sessionId, title: "lease" }).returning();
    const context = requestContext(sessionId, "subject:self", false, [], "natal");
    const params = { sessionId, conversationId: conv.id, content: "test", context, expectedLastId: 0, requestCost: 2 };
    const charge = await commitMessageSend(params);
    await expect(commitMessageSend(params)).rejects.toBeInstanceOf(RequestConflict);
    return { charge, params };
  }

  it.each([
    ["free", 0, 0, false],
    ["mixed", 2, 1, false],
    ["paid", 4, 2, false],
    ["unlimited", 10, 0, true],
  ] as const)("recovers %s exactly once after a crash", async (tier, used, paid, unlimited) => {
    const sessionId = "crash-" + tier;
    const { charge, params } = await begin(sessionId, used, unlimited);
    expect(charge).toMatchObject({ paidUnits: paid, unlimited });
    expect(await profile(sessionId)).toMatchObject({ requestsUsed: used + 2, requestsBalance: 8 - paid });
    expect((await reconcilePending()).recovered).toBe(0);
    await db.update(messages).set({ createdAt: new Date(Date.now() - 300000) }).where(eq(messages.id, charge.messageId));
    expect(await renewMessageLease(charge.messageId, params.context.calculationId)).toBe(true);
    expect((await reconcilePending()).recovered).toBe(0);
    await db.update(messages).set({ chatContext: params.context }).where(eq(messages.id, charge.messageId));
    const scans = await Promise.all([reconcilePending(), reconcilePending()]);
    expect(scans[0].recovered + scans[1].recovered).toBe(1);
    expect(await compensateMessageCharge(charge, sessionId, "late")).toBe(false);
    expect(await renewMessageLease(charge.messageId, params.context.calculationId)).toBe(false);
    expect(await profile(sessionId)).toMatchObject({ requestsUsed: used, requestsBalance: 8 });
    const [row] = await db.select().from(messages).where(eq(messages.id, charge.messageId));
    expect(row.chatContext?.status).toBe("failed");
    const ledger = await db.select().from(requestLedgerTable).where(eq(requestLedgerTable.sessionId, sessionId)).orderBy(requestLedgerTable.id);
    expect(ledger.map(r => [r.type, r.amount, r.metadata?.paidUnits])).toEqual([["charge", 2, paid], ["refund", 2, paid]]);
    await expect(commitMessageSend({ ...params, expectedLastId: row.id })).rejects.toBeInstanceOf(RequestConflict);
    const retry = await commitMessageSend({ ...params, expectedLastId: row.id, context: { ...params.context, requestId: "new" } });
    expect(await compensateMessageCharge(retry, sessionId, "provider_error")).toBe(true);
    expect(await profile(sessionId)).toMatchObject({ requestsUsed: used, requestsBalance: 8 });
  });

  it("rolls back failed refund writes and retries when the database recovers", async () => {
    const { charge } = await begin("rollback-recovery", 4);
    await db.update(messages).set({ createdAt: new Date(0) }).where(eq(messages.id, charge.messageId));
    await pool!.query("ALTER TABLE request_ledger ADD CONSTRAINT temporary_failure CHECK (type <> 'refund') NOT VALID");
    try {
      expect((await reconcilePending()).recovered).toBe(0);
      expect(await profile("rollback-recovery")).toMatchObject({ requestsUsed: 6, requestsBalance: 6 });
    } finally {
      await pool!.query("ALTER TABLE request_ledger DROP CONSTRAINT temporary_failure");
    }
    expect((await reconcilePending()).recovered).toBe(1);
    expect(await profile("rollback-recovery")).toMatchObject({ requestsUsed: 4, requestsBalance: 8 });
  });

  it("never compensates a committed answer even if delivery failed", async () => {
    const { charge, params } = await begin("saved-recovery", 5);
    const chatContext = { ...params.context, status: "complete" as const };
    await db.update(messages).set({ chatContext, createdAt: new Date(0) }).where(eq(messages.id, charge.messageId));
    await db.insert(messages).values({ conversationId: params.conversationId, content: "saved", role: "assistant", chatContext });
    expect(await compensateMessageCharge(charge, "saved-recovery", "disconnect")).toBe(false);
    expect((await reconcilePending()).recovered).toBe(0);
    expect(await profile("saved-recovery")).toMatchObject({ requestsUsed: 7, requestsBalance: 6 });
  });
});
