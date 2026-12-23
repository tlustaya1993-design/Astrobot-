import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { audienceReportQuery, financeReport, type AudienceRow } from "../admin-audience.js";
import { readProductEconomics, utcDay } from "../product-economics.js";
import { ensureModelUsageTable } from "../model-usage.js";
import { pool } from "@workspace/db";

vi.mock("@workspace/db", () => ({ pool: new PGlite() }));

describe("admin audience report", () => {
  let db: PGlite;
  const from = new Date("2026-12-01T00:00:00Z");
  const to = new Date("2026-12-02T00:00:00Z");

  beforeAll(async () => {
    db = pool as unknown as PGlite;
    await ensureModelUsageTable(pool!);
    await db.exec(`
      SET TIME ZONE 'Europe/Moscow';
      CREATE TABLE users (id int PRIMARY KEY, session_id text UNIQUE, email text, source text, is_test boolean);
      CREATE TABLE conversations (id int PRIMARY KEY, session_id text);
      CREATE TABLE messages (conversation_id int, role text, created_at timestamptz);
      CREATE TABLE payments (session_id text, status text, amount_rub text, created_at timestamptz, refunded_at timestamptz);
      INSERT INTO users VALUES
        (1, 'g', NULL, NULL, false),
        (2, 'r', 'member@example.invalid', NULL, false),
        (3, 't', 'tetia@example.invalid', 'tetia', false),
        (4, 'a', ' Admin@Example.invalid ', 'tetia', false),
        (5, 'test', NULL, 'tetia', true),
        (6, 'intro', NULL, 'tetia', false);
      INSERT INTO conversations VALUES
        (1, 'g'), (2, 'g'), (3, 'r'), (4, 't'), (5, 'a'), (6, 'test'), (7, 'missing'), (8, 'intro');
      INSERT INTO messages VALUES
        (1, 'user', '2026-11-30 23:59:59Z'),
        (1, 'user', '2026-12-01 00:00Z'),
        (2, 'user', '2026-12-01 23:59Z'),
        (1, 'user', '2026-12-02 00:00Z'),
        (1, 'user', '2026-12-02 00:00:01Z'),
        (3, 'assistant', '2026-12-01 10:00Z'),
        (4, 'user', '2026-12-01 10:00Z'),
        (5, 'user', '2026-12-01 10:00Z'),
        (6, 'user', '2026-12-01 10:00Z'),
        (7, 'user', '2026-12-01 10:00Z'),
        (8, 'assistant', '2026-12-01 10:00Z');
      INSERT INTO payments VALUES
        ('g', 'succeeded', '10.20', '2026-12-01 00:00Z', NULL),
        ('g', 'succeeded', '1.30', '2026-12-02 00:00Z', '2026-12-09 00:00Z'),
        ('r', 'refunded', '5.50', '2026-12-01 12:00Z', '2026-12-01 15:00Z'),
        ('t', 'succeeded', '3', '2026-12-01 12:00Z', NULL),
        ('a', 'refunded', '4', '2026-12-01 12:00Z', NULL),
        ('missing', 'succeeded', '6', '2026-12-01 12:00Z', NULL),
        ('g', 'pending', '30', '2026-12-01 12:00Z', NULL),
        ('g', 'canceled', '40', '2026-12-01 12:00Z', NULL),
        ('g', 'refunded', '50', '2026-11-30 23:59:59Z', '2026-12-01 10:00Z'),
        ('g', 'succeeded', '60', '2026-12-02 00:00:01Z', NULL);
      ALTER TABLE payments ADD COLUMN currency text DEFAULT 'RUB';
      ALTER TABLE payments ADD COLUMN package_code text DEFAULT 'test-pack';
      ALTER TABLE payments ADD COLUMN credits_granted integer DEFAULT 10;
    `);
  }, 20_000);
  afterAll(async () => { await db.close(); });

  async function report(start: Date | null, end: Date | null, admins = ["admin@example.invalid"]) {
    const query = new PgDialect().sqlToQuery(audienceReportQuery(admins, start, end));
    const { rows } = await db.query<AudienceRow>(query.sql, query.params);
    return financeReport(rows);
  }

  it("counts only user messages and unique UTC days, with team precedence and unmatched activity", async () => {
    const { audience } = await report(from, to);
    expect(audience.map(r => [r.segment, r.userMessages, r.activeProfiles, r.chatDays, r.profileDays])).toEqual([
      ["guest", 3, 1, 2, 2],
      ["registered", 0, 0, 0, 0],
      ["tetia", 1, 1, 1, 1],
      ["team", 2, 2, 1, 2],
      ["unknown", 1, 0, 1, 0],
      ["total", 7, 4, 2, 5],
    ]);
    expect(JSON.stringify(audience)).not.toMatch(/example\.invalid|session_id|profile_id|missing/);
  });

  it("reconciles both refund representations once, by payment creation time, preserving legacy totals", async () => {
    const result = await report(from, to);
    expect(result).toMatchObject({ paymentsCount: 4, revenue: 19.2, refunded: 1.3 });
    expect(result.audience.map(r => [r.segment, r.paymentsCount, r.gross, r.refundsCount, r.refunded, r.revenue])).toEqual([
      ["guest", 2, 11.5, 1, 1.3, 10.2],
      ["registered", 1, 5.5, 1, 5.5, 0],
      ["tetia", 1, 3, 0, 0, 3],
      ["team", 1, 4, 1, 4, 0],
      ["unknown", 1, 6, 0, 0, 6],
      ["total", 6, 30, 3, 10.8, 19.2],
    ]);
  });

  it("supports unrestricted and empty ranges, retaining zero rows without an admin allowlist", async () => {
    const all = await report(null, null, []);
    expect(all.audience.find(r => r.segment === "team")?.activeProfiles).toBe(1);
    expect(all.audience.find(r => r.segment === "total")).toMatchObject({ userMessages: 9, paymentsCount: 8 });
    const empty = await report(null, new Date("2025-01-01Z"), []);
    expect(empty.audience).toHaveLength(6);
    for (const row of empty.audience) {
      expect(row).toMatchObject({ activeProfiles: 0, userMessages: 0, paymentsCount: 0, refundsCount: 0, revenue: 0 });
    }
  });

  it("reconciles net product sales and UTC user-days with finance minus unmatched and team records", async () => {
    expect(utcDay("2026-02-29")).toBeNull();
    const day = utcDay("2026-12-01")!;
    const result = await readProductEconomics(day, day, ["admin@example.invalid"]);
    expect(result).toEqual({
      sales: [{ code: "test-pack", sales: 2, credits: 20, net: 13.2 }],
      chatDays: 2, usage: [],
    });
    const finance = await report(day, new Date("2026-12-01T23:59:59.999Z"));
    expect(finance.revenue - finance.audience.find(r => r.segment === "unknown")!.revenue)
      .toBeCloseTo(result.sales[0].net);
  });
});
