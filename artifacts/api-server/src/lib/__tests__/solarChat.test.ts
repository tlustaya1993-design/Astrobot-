import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle } from "drizzle-orm/pglite";
import type { Request, Response } from "express";
import {
  contactsTable,
  conversations,
  db,
  ensureBootstrapSchema,
  messages,
  pool,
  runDbMigrations,
  usersTable,
} from "@workspace/db";
import router from "../../routes/openai/conversations.js";

const inputs = vi.hoisted(() => [] as string[]);
vi.mock("@workspace/db", async (importOriginal) => {
  const schema = await importOriginal<typeof import("@workspace/db")>();
  const client = new PGlite({ extensions: { pgcrypto } });
  return { ...schema, pool: client, db: drizzle(client) };
});
vi.mock("../ai-rate-limit.js", () => ({
  detectTier: () => "registered",
  checkAiThrottle: async () => ({ ok: true }),
  markInFlight: vi.fn(),
  clearInFlight: vi.fn(),
}));
vi.mock("@workspace/integrations-anthropic-ai", () => ({
  hasClaudeProvider: () => false,
  isOpenRouterProvider: () => false,
  resolveClaudeModelId: String,
}));
vi.mock("../metered-model.js", () => ({
  meteredOpenAIStream: async function* (request: unknown) {
    inputs.push(JSON.stringify(request));
    yield { choices: [{ delta: { content: "OLD_UNTRUSTED Солнце в Тельце" } }] };
    yield { choices: [{ finish_reason: "stop" }] };
  },
}));
vi.mock("../telegram-alert.js", () => ({ sendTelegramAlert: async () => {}, sendN8nAlert: async () => {} }));

beforeAll(async () => {
  if (!(pool instanceof PGlite)) throw new Error("Isolated database required");
  await ensureBootstrapSchema(pool);
  await runDbMigrations(pool);
}, 60000);
afterAll(async () => {
  await (pool as unknown as PGlite).close();
});

function send(id: number, content: string, contactId: number | null) {
  return new Promise<string>((resolve, reject) => {
    const req = {
      method: "POST",
      url: `/conversations/${id}/messages`,
      sessionId: "owner",
      body: { content, contactId, contactExtendedMode: contactId != null },
      headers: {},
    } as unknown as Request;
    let data = "";
    const res = {
      setHeader: vi.fn(),
      on: vi.fn(),
      write: (chunk: string) => {
        data += chunk;
      },
      end: () => resolve(data),
      status: () => res,
      json: (body: unknown) => resolve(JSON.stringify(body)),
    } as unknown as Response;
    router(req, res, reject);
  });
}

it("switches contact to self, recomputes after edits and blocks failed calculations before debit", async () => {
  const profile = { birthDate: "1993-11-16", birthTime: "12:00", birthLat: 51.48, birthLng: 0 };
  await db.insert(usersTable).values({ ...profile, sessionId: "owner", requestsBalance: 30 });
  const [partner, other] = await db
    .insert(contactsTable)
    .values([
      { ...profile, sessionId: "owner", name: "CONTACT_ONLY", birthDate: "1993-05-14" },
      { ...profile, sessionId: "other", name: "OTHER" },
    ])
    .returning();
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "test" }).returning();
  expect(await send(chat.id, "Соляр 2027", partner.id)).toContain('"done":true');
  expect(inputs[0]).toContain("2027-05-");
  expect(await send(chat.id, "Соляр 2027", null)).toContain('"done":true');
  expect(inputs[1]).toContain("2027-11-16T18:04");
  expect(inputs[1]).not.toMatch(/CONTACT_ONLY|OLD_UNTRUSTED/);
  expect((await db.select().from(conversations))[0]).toMatchObject({
    contactId: null,
    contactExtendedMode: false,
  });
  await db.update(usersTable).set({ birthTime: "00:00" });
  expect(await send(chat.id, "Ошибка, пересчитай", null)).toContain("2027-11-16T06:04");
  expect(inputs[2]).not.toMatch(/2027-11-16T18:04:|OLD_UNTRUSTED/);
  const before = await db.select().from(messages);
  await db.update(usersTable).set({ birthTimeUnknown: true });
  expect(await send(chat.id, "Соляр 2027", null)).toContain("error");
  expect(await send(chat.id, "Соляр 2027", other.id)).toContain("error");
  expect(inputs).toHaveLength(3);
  expect(await db.select().from(messages)).toEqual(before);
}, 30000);
