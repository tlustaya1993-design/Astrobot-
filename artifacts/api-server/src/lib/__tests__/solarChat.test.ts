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
  requestLedgerTable,
  memoriesTable,
  pool,
  runDbMigrations,
  usersTable,
} from "@workspace/db";
import router from "../../routes/openai/conversations.js";
import * as astrology from "../astrology.js";

import { eq } from "drizzle-orm";
import { reconcilePending, compensateMessageCharge } from "../billing-ledger.js";
import { solarWindows } from "../forecast.js";
const output = vi.hoisted(() => ({
  claude: false,
  text: "1. Важно сохранить резерв.\n2. Обсудите совместный бюджет.",
  finish: "stop",
  wait: Promise.resolve(),
  fromSolarPrompt: false,
  queue: [] as string[],
}));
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
  hasClaudeProvider: () => output.claude,
  isOpenRouterProvider: () => false,
  resolveClaudeModelId: String,
}));
vi.mock("../metered-model.js", () => ({
  meteredClaudeStream: async function* (request: unknown) {
    inputs.push(JSON.stringify(request));
    yield { type: "content_block_delta", delta: { type: "text_delta", text: output.text } };
    yield { type: "message_delta", delta: { stop_reason: output.finish } };
    if (output.finish !== "disconnect") yield { type: "message_stop" };
  },
  meteredClaudeMessage: async () => ({ content: [{ type: "text", text: "[]" }] }),
  meteredOpenAIStream: async function* (request: unknown) {
    inputs.push(JSON.stringify(request));
    await output.wait;
    let content = output.queue.shift() ?? output.text;
    if (output.fromSolarPrompt) {
      const system = (request as { messages: { content: string }[] }).messages[0].content;
      const solar = system.split("=== СОЛЯРНАЯ КАРТА 2027 (")[1];
      const house = solar?.match(/Меркурий:[^\n]*?\((?:солярный )?(\d+) дом\)/)?.[1];
      if (!house) throw new Error("Missing solar Mercury");
      content = `Меркурий в ${house}-м доме соляра. Обсудим рабочий график.`;
    }
    yield { choices: [{ delta: { content } }] };
    if (output.finish === "disconnect") throw new Error("provider interrupted");
    yield { choices: [{ finish_reason: output.finish }] };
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

function send(
  id: number,
  content: string,
  contactId: number | null,
  requestId?: string,
  disconnected = false,
  options: Record<string, unknown> = {},
) {
  return new Promise<string>((resolve, reject) => {
    const req = {
      method: "POST",
      url: `/conversations/${id}/messages`,
      sessionId: "owner",
      body: { content, contactId, requestId, contactExtendedMode: contactId != null, ...options },
      headers: {},
    } as unknown as Request;
    let data = "";
    const res = {
      setHeader: vi.fn(),
      on: (_: string, close: () => void) => {
        if (disconnected) close();
      },
      write: (chunk: string) => {
        data += chunk;
      },
      end: (chunk = "") => resolve(data + chunk),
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
  expect(await send(chat.id, "Соляр 2027 в Лондоне", partner.id)).toContain('"done":true');
  expect(inputs[0]).toContain("2027-05-");
  expect(await send(chat.id, "Соляр 2027 в Лондоне", null)).toContain('"done":true');
  expect(inputs[1]).toContain("2027-11-16T18:04");
  expect(inputs[1]).not.toContain("совместный бюджет");
  expect(inputs[1]).not.toMatch(/CONTACT_ONLY|OLD_UNTRUSTED/);
  expect((await db.select().from(conversations))[0]).toMatchObject({
    contactId: null,
    contactExtendedMode: false,
  });
  await db.update(usersTable).set({ birthTime: "00:00" });
  expect(await send(chat.id, "Ошибка, пересчитай", null)).toContain('"done":true');
  expect(inputs[2]).toContain("2027-11-16T06:04");
  expect(inputs[2]).not.toMatch(/2027-11-16T18:04:|OLD_UNTRUSTED/);
  expect(inputs[2]).not.toContain("совместный бюджет");
  await db.insert(memoriesTable).values([
    { sessionId: "owner", content: "Мне 33 года" },
    { sessionId: "owner", content: "OLD_UNTRUSTED Солнце в Тельце" },
  ]);
  const key = "test_request_12345678";
  expect(await send(chat.id, "А что с карьерой весной?", null, key, true)).toEqual("");
  expect(inputs[3]).toContain("Мне 33 года");
  expect(inputs[3]).not.toMatch(/OLD_UNTRUSTED/);
  const saved = await db.select().from(messages);
  expect(saved.at(-1)?.chatContext).toMatchObject({
    year: 2027,
    method: "solar",
    subject: "subject:self",
    status: "complete",
  });
  expect(saved[3].chatContext?.profileVersion).not.toEqual(saved[5].chatContext?.profileVersion);
  expect(await send(chat.id, "А что с карьерой весной?", null, key)).toContain('"done":true');
  expect(inputs).toHaveLength(4);
  const before = await db.select().from(messages);
  await db.update(usersTable).set({ birthTimeUnknown: true });
  expect(await send(chat.id, "Соляр 2027", null)).toContain("error");
  expect(await send(chat.id, "Соляр 2027", other.id)).toContain("error");
  expect(inputs).toHaveLength(4);
  expect(await db.select().from(messages)).toEqual(before);
}, 30000);

it("replaces a legacy May reading, rejects date conflicts before debit and retains normal follow-ups", async () => {
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "regression" }).returning();
  const profile = { birthDate: "1993-11-16", birthTime: "00:00", birthLat: 51.48, birthLng: 0,
    birthTimeUnknown: false, requestsUsed: 50, requestsBalance: 30 };
  await db.insert(usersTable).values({ ...profile, sessionId: "owner" })
    .onConflictDoUpdate({ target: usersTable.sessionId, set: profile });
  await db.insert(memoriesTable).values({ sessionId: "owner", content: "Люблю велопрогулки" });
  const compute = vi.spyOn(astrology, "calcSolarReturn");
  const oldText = output.text;
  try {
    const ask = (text: string) => send(chat.id, text, null);
    const accounting = async () => ({
      users: await db.select({ used: usersTable.requestsUsed, balance: usersTable.requestsBalance }).from(usersTable),
      ledger: await db.select().from(requestLedgerTable).orderBy(requestLedgerTable.id),
      messages: await db.select().from(messages).where(eq(messages.conversationId, chat.id)).orderBy(messages.id),
      calls: inputs.length,
    });
    expect(await ask("Сделай подробный анализ моего соляра на 2027 год в Лондоне с учётом натальной карты и ключевых транзитов. Составь помесячный прогноз.")).toContain('"done":true');
    const first = (await accounting()).messages.at(-1)!;
    // Reproduce a persisted pre-fix answer without corrupting the calculation engine.
    await db.update(messages).set({
      content: "14 мая — день рождения. Меркурий в Близнецах. Венера в Овне. STALE_MAY_STORY.",
      chatContext: { ...first.chatContext!, asOf: "2027-05-14T12:00:00Z", until: "2028-05-14T12:00:00Z" },
    }).where(eq(messages.id, first.id));
    const before = await accounting();
    expect(await ask("У меня ДР 14 мая")).toContain("не совпадает");
    expect(await ask("Прогноз на календарный 2027 год")).toContain("календаря");
    expect(await accounting()).toEqual(before);
    compute.mockClear();
    output.text = "Меркурий в Близнецах. Венера в Овне.";
    const rejected = await ask("У меня ДР 16го");
    expect(rejected).toContain('"error"');
    expect(rejected).not.toContain(output.text);
    expect((await accounting()).users).toEqual(before.users);
    compute.mockClear();
    output.fromSolarPrompt = true;
    const corrected = await ask("У меня ДР 16го");
    expect(compute).toHaveBeenCalledWith("1993-11-16", "00:00", 51.48, 0, 2027);
    const fresh = compute.mock.results[0].value as astrology.SolarReturn;
    expect(fresh.date).toMatch(/^2027-11-16T06:04/);
    const request = inputs.at(-1)!;
    expect(request).toContain(JSON.stringify(astrology.formatSolarReturnForPrompt(fresh)).slice(1, -1));
    expect(request).toContain("НАЛОЖЕНИЕ СОЛЯРА НА НАТАЛ");
    expect(request).toContain("соляр.Солнце соединение натал.Солнце");
    expect(request).not.toMatch(/STALE_MAY_STORY|14 мая|2027-05-14|велопрогулки/);
    const mercury = fresh.chart.planets.find(p => p.planet === "Меркурий")!;
    const verified = `Меркурий в ${mercury.house}-м доме соляра.`;
    expect(corrected).toContain(verified);
    expect(corrected).not.toContain("Период UTC");
    expect(corrected).not.toContain("Доступен только рассчитанный разбор");
    const latest = (await accounting()).messages.at(-1)!;
    expect(latest.chatContext?.asOf).toBe(fresh.date);
    expect(latest.chatContext?.solarHeader).toMatchObject({ year: 2027, place: "Лондон, Великобритания", returnTime: "06:04" });
    expect(latest.content).not.toContain("Europe/London");
    expect(latest.chatContext?.calculationId).not.toBe(first.chatContext?.calculationId);
    expect(latest.content).toContain(verified);
    output.fromSolarPrompt = false;
    output.text = oldText;
    expect(await ask("А как это связано с карьерой?")).toContain('"done":true');
    expect(inputs.at(-1)).toContain("рабочий график");
    expect(inputs.at(-1)).toContain("велопрогулки");
    expect(inputs.at(-1)).not.toContain("STALE_MAY_STORY");
    expect((await accounting()).messages.at(-1)?.chatContext).toMatchObject({ method: "solar", year: 2027 });
    expect((await accounting()).messages.at(-1)?.chatContext?.solarHeader?.place).toContain("Лондон");
    expect(await ask("Расскажи про мой характер")).toContain('"done":true');
    expect((await accounting()).messages.at(-1)?.chatContext?.method).toBe("natal");
    expect(inputs.at(-1)).not.toContain("СОЛЯРНАЯ КАРТА");
  } finally {
    compute.mockRestore();
    output.fromSolarPrompt = false;
    output.text = oldText;
  }
}, 30000);

it("refunds once on invalid content, interruptions, output limits, empty and unsaved responses", async () => {
  await db.update(usersTable).set({ birthTimeUnknown: false, requestsUsed: 50, requestsBalance: 10 });
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "errors" }).returning();
  for (const [text, finish] of [
    ["Солнце в Тельце", "stop"],
    ["", "stop"],
    ["Обрыв", "disconnect"],
    ["Лимит", "length"],
    ["Нет финала", ""],
    ["DB_FAIL", "stop"],
  ]) {
    if (text === "DB_FAIL")
      await (pool as unknown as PGlite).query(
        "ALTER TABLE messages ADD CONSTRAINT reject_test CHECK (content NOT LIKE '%DB_FAIL%')",
      );
    output.text = text;
    output.finish = finish;
    const result = await send(chat.id, "Соляр 2027 в Лондоне", null);
    expect(result).toContain('"error"');
    expect(result).not.toContain('"done":true');
    if (text) expect(result.includes(text)).toBe(false);
    const rows = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
    expect(rows.every((r) => r.role === "user" && r.chatContext?.status === "failed")).toBe(true);
    const last = rows.at(-1)!;
    const [refund] = await db
      .select()
      .from(requestLedgerTable)
      .where(eq(requestLedgerTable.idempotencyKey, "refund:msg:" + last.id));
    expect(refund.amount).toBeGreaterThan(0);
    expect(
      await compensateMessageCharge(
        {
          messageId: last.id,
          paidUnits: refund.amount,
          freeUnits: 0,
          requestCost: refund.amount,
          unlimited: false,
        },
        "owner",
        "duplicate",
      ),
    ).toBe(false);
    expect((await db.select().from(usersTable))[0]).toMatchObject({ requestsUsed: 50, requestsBalance: 10 });
  }
}, 30000);

it("prevents concurrent duplicate debit and rebinding the in-flight answer", async () => {
  output.text = "Обсудите приоритеты.";
  output.finish = "stop";
  let release!: () => void;
  output.wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "parallel" }).returning();
  const [partner] = await db.select().from(contactsTable).where(eq(contactsTable.sessionId, "owner"));
  const count = inputs.length;
  const first = send(chat.id, "Натальная карта", null, "concurrent_request_1");
  try {
    await vi.waitFor(() => expect(inputs.length).toBe(count + 1), { timeout: 5000 });
    expect(await send(chat.id, "Натальная карта", null, "concurrent_request_1")).toContain("error");
    expect(await send(chat.id, "Синастрия", partner.id)).toContain("error");
  } finally {
    release();
  }
  expect(await first).toContain('"done":true');
  const rows = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.chatContext?.subject === "subject:self")).toBe(true);
}, 15000);
import auth from "../../routes/auth.js";
import users from "../../routes/users.js";

it("keeps the onboarding profile and free allowance through registration and a follow-up to a legacy intro", async () => {
  const sessionId = "fresh-profile";
  function invoke(r: typeof router, method: string, url: string, body: object) {
    return new Promise<unknown>((resolve, reject) => {
      const req = { method, url, body, sessionId, headers: {} } as unknown as Request;
      const res = { json: resolve, status: () => res } as unknown as Response;
      r(req, res, reject);
    });
  }
  const profile = {
    birthDate: "1992-10-10",
    birthTime: "12:00",
    birthLat: 51.48,
    birthLng: 0,
    onboardingDone: true,
  };
  expect(await invoke(users, "PUT", "/me", profile)).toMatchObject({
    birthDate: profile.birthDate,
    onboardingDone: true,
  });
  expect(
    await invoke(auth, "POST", "/register", {
      email: "test@example.invalid",
      password: "test-password",
      sessionId,
    }),
  ).toMatchObject({ sessionId });
  expect(await invoke(users, "GET", "/me", {})).toMatchObject({
    birthDate: profile.birthDate,
    onboardingDone: true,
  });
  const [dialog] = await db.insert(conversations).values({ sessionId: "owner", title: "2027" }).returning();
  await db
    .update(usersTable)
    .set({ introConversationId: dialog.id, birthTimeUnknown: false, requestsUsed: 0, freeRequestsLimit: 3 })
    .where(eq(usersTable.sessionId, "owner"));
  await db
    .insert(messages)
    .values({
      role: "assistant",
      messageType: "astro",
      content: "Обсудим запуск проекта. Солнце в Тельце.",
      conversationId: dialog.id,
    });
  output.text = "Давайте уточним приоритеты.";
  output.finish = "stop";
  let continued = await send(dialog.id, "Расскажи подробнее", null);
  if (continued.includes("solarCard")) {
    const asked = JSON.parse(continued);
    continued = await send(dialog.id, "Лондон", null, undefined, false, {
      solarReply: asked.solarCard.deliveryId,
      solarPlace: { label: "Лондон", lat: 51.5074, lng: -0.1278 },
    });
    if (continued.includes("solarCard")) {
      const confirm = JSON.parse(continued);
      continued = await send(dialog.id, "Да", null, undefined, false, {
        solarReply: confirm.solarCard.deliveryId,
      });
    }
  }
  expect(continued).toContain('"done":true');
  expect(continued).toContain('"method":"solar"');
  expect(continued).toContain('"phase":"checking"');
  expect(inputs.at(-1)).toContain("Обсудим запуск проекта");
  expect(inputs.at(-1)).not.toContain("Солнце в Тельце");
  expect(inputs.at(-1)).toContain("СОЛЯРНАЯ КАРТА 2027");
  expect((await db.select().from(usersTable).where(eq(usersTable.sessionId, "owner")))[0].requestsUsed).toBe(
    1,
  );
}, 30000);

it("checks Claude output and requires a complete terminal event", async () => {
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "Claude" }).returning();
  output.claude = true;
  try {
    output.finish = "end_turn";
    output.text = "Солнце в Тельце";
    expect(await send(chat.id, "Соляр 2027 в Лондоне", null)).toContain('"error"');
    output.text = "Обсудим варианты.";
    output.finish = "max_tokens";
    expect(await send(chat.id, "Соляр 2027 в Лондоне", null)).toContain('"error"');
    output.finish = "end_turn";
    expect(await send(chat.id, "Соляр 2027 в Лондоне", null)).toContain('"done":true');
    const rows = await db.select().from(messages).where(eq(messages.conversationId, chat.id));
    expect(rows.filter((m) => m.role === "assistant")).toHaveLength(1);
  } finally {
    output.claude = false;
  }
}, 15000);

it("fences late provider output after recovery and allows a long new response", async () => {
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "late" }).returning();
  const balance = async () => {
    const [row] = await db.select().from(usersTable).where(eq(usersTable.sessionId, "owner"));
    return [row.requestsUsed, row.requestsBalance];
  };
  const initial = await balance();
  output.finish = "stop";
  output.text = "Late answer";
  let release!: () => void;
  output.wait = new Promise<void>(resolve => { release = resolve; });
  const count = inputs.length;
  const late = send(chat.id, "Натальная карта", null);
  try {
    await vi.waitFor(() => expect(inputs.length).toBe(count + 1), { timeout: 5000 });
    await db.update(messages).set({ createdAt: new Date(0) }).where(eq(messages.conversationId, chat.id));
    expect((await reconcilePending()).recovered).toBe(1);
  } finally {
    release();
  }
  const rejected = await late;
  expect(rejected).not.toContain("Late answer");
  expect(rejected).not.toContain('"done":true');
  expect(await balance()).toEqual(initial);
  output.text = "Обсудите свои приоритеты. ".repeat(600) + "Конец разбора.";
  const result = await send(chat.id, "Натальная карта", null);
  expect(result).toContain("Конец разбора.");
  expect(result).toContain('"done":true');
  const rows = await db.select().from(messages).where(eq(messages.conversationId, chat.id)).orderBy(messages.id);
  expect(rows.map(row => row.chatContext?.status)).toEqual(["failed", "complete", "complete"]);
  expect(rows[2].content).toContain(output.text);
}, 30000);

it("restores a free city card, resumes the original once and scopes the result to subject and year", async () => {
  const profile = { birthDate:"1993-11-16", birthTime:"12:00", birthLat:51.48, birthLng:0,
    birthPlace:"Лондон", birthTimeUnknown:false, requestsUsed:50, requestsBalance:40 };
  await db.insert(usersTable).values({ ...profile, sessionId:"owner" })
    .onConflictDoUpdate({target:usersTable.sessionId, set:profile});
  await db.insert(memoriesTable).values({ sessionId:"owner", content:"Живу в Казани" });
  const [partner] = await db.insert(contactsTable).values({
    sessionId:"owner",name:"Тест",birthDate:profile.birthDate,birthTime:"12:00",birthLat:51.48,birthLng:0,birthPlace:"Лондон"
  }).returning();
  output.wait = Promise.resolve();
  output.finish = "stop";
  output.text = "Обсудим приоритеты.";
  const create = async () => (await db.insert(conversations).values({sessionId:"owner",title:"location"}).returning())[0].id;
  const id = await create();
  const read = () => new Promise<{messages: {content:string; solarCard?: {deliveryId:string}}[]}>((resolve,reject)=>{
    const req = {method:"GET",url:"/conversations/"+id,sessionId:"owner",headers:{}} as unknown as Request;
    const res = {setHeader:vi.fn(),json:resolve,status:()=>res} as unknown as Response;
    router(req,res,reject);
  });
  const account = async () => (await db.select().from(usersTable).where(eq(usersTable.sessionId,"owner")))[0];
  const ledger = async () => (await db.select().from(requestLedgerTable)).length;
  const start = await ledger(), count = inputs.length;
  const original = "Соляр 2030. Разбери карьеру.";
  const first = JSON.parse(await send(id,original,null,"city_request_2030_self"));
  expect(first.solarCard).toMatchObject({original, birth:{label:"Лондон"},home:{label:"Казань"}});
  expect((await read()).messages.map(m => m.content)).toEqual([original, first.prompt]);
  expect((await read()).messages.at(-1)?.solarCard).toEqual(first.solarCard);
  expect(await ledger()).toBe(start);
  expect(inputs).toHaveLength(count);
  const answer = await send(id,"В Москве",null);
  expect(answer).toContain("Обсудим приоритеты.");
  expect(answer).not.toContain("Период UTC");
  expect(inputs.at(-1)).toContain(original);
  expect((await read()).messages.map(m=>m.content)).toHaveLength(2);
  expect((await read()).messages[0].content).toBe(original);
  expect(await send(id,original,null,undefined,false,{solarReply:first.solarCard.deliveryId})).toContain("error");
  expect(await ledger()).toBe(start+1);
  expect(await account()).toMatchObject({...profile,requestsBalance:39,requestsUsed:51});
  const fresh = JSON.parse(await send(await create(),"Соляр 2030",null));
  expect(fresh.solarCard).toBeTruthy();
  expect(fresh.solarCard.places?.some((place: {hint?:string; label:string}) => place.hint === "Прошлый соляр" && place.label === "Москва")).toBe(true);
  expect(await send(id,"Пересчитай соляр 2030 в Париже",null)).toContain('"done":true');
  expect(inputs.at(-1)).toContain("Париж, Франция");
  expect(inputs.at(-1)).toContain("Управитель ASC соляра");
  expect(await send(id,"Соляр 2031",null)).toContain("solarCard");
  const unknown = JSON.parse(await send(id,"Пока не знаю",null));
  expect(unknown.solarCard.uncertain).toBe(true);
  const conditional = await send(id,"Соляр 2031",null,undefined,false,{
    solarReply:unknown.solarCard.deliveryId,solarPlace:{...unknown.solarCard.birth, provisional:true}
  });
  expect(conditional).toContain('"done":true');
  const contact = JSON.parse(await send(id,"Соляр 2030",partner.id));
  expect(contact.prompt).toContain("Тест");
  expect(contact.solarCard.home).toBeUndefined();
  const repeated = JSON.parse(await send(id,"Соляр 2030",null));
  expect(repeated.prompt).toContain("Тест");
  expect(repeated.solarCard.original).toBe("Соляр 2030");
  expect((await db.select().from(conversations).where(eq(conversations.id, id)))[0]?.contactId).toBe(partner.id);
  const date = JSON.parse(await send(id,"Соляр 2027 в Токио",partner.id));
  expect(date.solarCard.confirmDate).toContain("17.11.2027");
  const before = await ledger();
  expect(await send(id,"Да",partner.id)).toContain('"done":true');
  expect(await ledger()).toBe(before+1);
  expect(await send(id,"Натальная карта",null)).toContain('"done":true');
  expect(await send(id,"Транзиты сегодня",null)).toContain('"done":true');
  const yearId = await create();
  const unpaid = await ledger();
  const asked = JSON.parse(await send(yearId, "Соляр", null));
  const windows = solarWindows("1993-11-16");
  expect(asked.solarCard.periods).toEqual(windows);
  expect(asked.solarCard.selectedYear).toBe(windows[0].year);
  expect(asked.prompt).toMatch(/город|встреч/i);
  expect(asked.solarCard.places?.some((place: {label:string}) => place.label === "Казань")).toBe(true);
  expect(asked.solarCard.places?.some((place: {hint?:string}) => place.hint === "Город рождения")).toBe(false);
  const switched = JSON.parse(await send(yearId, "Соляр", null, undefined, false, {
    solarReply: asked.solarCard.deliveryId, solarYear: windows[1].year,
  }));
  expect(switched.solarCard.selectedYear).toBe(windows[1].year);
  expect(switched.prompt).toMatch(/планируешь|встреч/i);
  expect(await ledger()).toBe(unpaid);
  const unknownNext = JSON.parse(await send(yearId, "Не помню", null));
  expect(unknownNext.solarCard.uncertain).toBe(true);
}, 30000);

it("calculates the next solar on 30 December instead of treating it as already active", async () => {
  const profile = { birthDate: "1993-11-16", birthTime: "12:00", birthLat: 51.48, birthLng: 0,
    birthPlace: "Лондон", birthTimeUnknown: false, requestsUsed: 50, requestsBalance: 40 };
  await db.insert(usersTable).values({ ...profile, sessionId: "owner" })
    .onConflictDoUpdate({ target: usersTable.sessionId, set: profile });
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "next-solar" }).returning();
  const windows = solarWindows("1993-11-16");
  output.text = "Обсудим, как этот год меняет работу, деньги и опору, без выдуманных положений.";
  const before = inputs.length;
  const first = await send(chat.id, "А теперь рассчитай мой следующий соляр.", null);
  let answer = first;
  if (first.includes("solarCard")) {
    const asked = JSON.parse(first);
    expect(asked.solarCard.selectedYear).toBe(windows[1].year);
    expect(asked.solarCard.future).toBe(true);
    expect(asked.solarCard.periods).toEqual(windows);
    expect(asked.prompt).toMatch(/планируешь/i);
    answer = await send(chat.id, "Лондон", null, undefined, false, {
      solarReply: asked.solarCard.deliveryId,
      solarPlace: { label: "Лондон", lat: 51.48, lng: 0 },
      solarYear: windows[1].year,
    });
  }
  expect(answer).toContain('"done":true');
  expect(answer).toContain(`"year":${windows[1].year}`);
  expect(answer).not.toContain("не могу рассчитать соляр заранее");
  expect(inputs.length).toBe(before + 1);
  expect(inputs.at(-1)).toContain("Возвращение ещё впереди");
  expect(inputs.at(-1)).toContain(`Соляр ${windows[1].year}`);
  expect(inputs.at(-1)).toContain("карта этого следующего соляра уже рассчитана");
}, 30000);

it("relocates the solar header and houses when asked to recalculate for Moscow", async () => {
  const profile = { birthDate: "1993-11-16", birthTime: "12:00", birthLat: 51.48, birthLng: 0,
    birthPlace: "Лондон", birthTimeUnknown: false, requestsUsed: 50, requestsBalance: 40 };
  await db.insert(usersTable).values({ ...profile, sessionId: "owner" })
    .onConflictDoUpdate({ target: usersTable.sessionId, set: profile });
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "move-city" }).returning();
  output.text = "Обсудим, как этот год меняет работу, деньги и опору, без выдуманных положений.";
  expect(await send(chat.id, "Соляр 2027 в Лондоне", null)).toContain('"done":true');
  const moved = await send(chat.id, "А теперь пересчитай по Москве", null);
  expect(moved).toContain('"done":true');
  expect(moved).toContain("Москва");
  expect(inputs.at(-1)).toContain("Москва, Россия");
  expect(inputs.at(-1)).not.toContain("Место встречи: Лондон");
  const latest = (await db.select().from(messages).where(eq(messages.conversationId, chat.id)).orderBy(messages.id)).at(-1);
  expect(latest?.chatContext?.solarPlace).toMatchObject({ label: "Москва", lat: 55.7558, lng: 37.6173 });
  expect(latest?.chatContext?.solarHeader).toMatchObject({ place: "Москва, Россия", recalculated: true });
  const again = await send(chat.id, "Пересчитай этот соляр для Москвы.", null);
  expect(again).toContain('"done":true');
  const unknown = JSON.parse(await send(chat.id, "Пересчитай этот соляр для Атлантиды.", null));
  expect(unknown.solarCard).toBeTruthy();
  expect((await db.select().from(messages).where(eq(messages.conversationId, chat.id)).orderBy(messages.id)).at(-1)?.chatContext?.solarPlace?.label).not.toBe("Атлантида");
}, 30000);

it("renames a two-planet stellium without asking the model again", async () => {
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "stellium-rename" }).returning();
  output.queue = ["В соляре стеллиум Марса и Юпитера. Обсудим карту года."];
  const before = inputs.length;
  const answer = await send(chat.id, "Соляр 2027 в Лондоне", null);
  expect(answer).toContain("В соляре соединение Марса и Юпитера.");
  expect(answer).not.toContain("стеллиум Марса и Юпитера");
  expect(inputs.length).toBe(before + 1);
  expect(inputs.at(-1)).not.toContain("Предыдущий черновик не прошёл сверку");
}, 30000);

it("delivers the verified part of a solar draft without a second generation", async () => {
  const [chat] = await db.insert(conversations).values({ sessionId: "owner", title: "salvage-check" }).returning();
  output.queue = [
    "Солнце в Тельце. Обсудим, как этот год меняет работу, деньги и опору, без выдуманных положений.",
  ];
  const before = inputs.length;
  const answer = await send(chat.id, "Соляр 2027 в Лондоне", null);
  expect(answer).toContain("Обсудим, как этот год меняет работу, деньги и опору, без выдуманных положений.");
  expect(answer).not.toContain("Солнце в Тельце");
  expect(answer).toContain("solarHeader");
  expect(answer).toContain('"done":true');
  expect(inputs.length).toBe(before + 1);
}, 30000);
