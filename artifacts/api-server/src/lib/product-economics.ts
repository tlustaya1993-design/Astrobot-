import { pool } from "@workspace/db";
import { readModelUsage } from "./model-usage.js";

// Only whole UTC dates: model metering has no finer time resolution.
export function utcDay(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? date : null;
}

export async function readProductEconomics(from: Date, through: Date, admins: string[]) {
  if (!pool) throw new Error("Database unavailable");
  const end = new Date(through.getTime() + 86400000);
  const params = [from, end, admins];
  // Include Tetia in the product as a whole. Unmatched and internal payments
  // stay in the original /finance report, not in projected product revenue.
  const [sales, activity, usage] = await Promise.all([
    pool.query<{ code: string; sales: number; credits: number; net: number }>(`
      SELECT p.package_code AS code, count(*)::int AS sales,
             sum(p.credits_granted)::int AS credits, sum(p.amount_rub::numeric)::float8 AS net
      FROM payments p JOIN users u ON u.session_id = p.session_id
      WHERE p.status = 'succeeded' AND p.refunded_at IS NULL AND p.currency = 'RUB'
        AND p.created_at >= $1 AND p.created_at < $2
        AND NOT u.is_test AND (u.email IS NULL OR lower(trim(u.email)) <> ALL($3::text[]))
      GROUP BY p.package_code ORDER BY p.package_code`, params),
    pool.query<{ days: number }>(`
      SELECT count(DISTINCT (u.id, (m.created_at AT TIME ZONE 'UTC')::date))::int AS days
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
        JOIN users u ON u.session_id = c.session_id
      WHERE m.role = 'user' AND m.created_at >= $1 AND m.created_at < $2
        AND NOT u.is_test AND (u.email IS NULL OR lower(trim(u.email)) <> ALL($3::text[]))`, params),
    readModelUsage(from, through),
  ]);
  return { sales: sales.rows, chatDays: activity.rows[0].days, usage };
}
