import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { logger } from "./logger.js";

export async function trackTetia(id: string, raw: unknown, conversationId?: number) {
  const tag = typeof raw === "string" && /^(yt|tt|ig)_[a-z0-9_-]{1,61}$/.test(raw) ? raw : "direct";
  try {
    const visitor = createHmac("sha256", process.env.BOT_API_SECRET!.trim())
      .update("tetia-visit:" + id).digest("hex");
    const result = await db.execute(sql`
      INSERT INTO tetia_visits AS v (visitor, tag, conversation_id, issued_at)
      VALUES (${visitor}, ${tag}, ${conversationId ?? null}, ${conversationId ? sql`now()` : sql`NULL`})
      ON CONFLICT (visitor) DO UPDATE SET
        tag = CASE WHEN v.tag = 'direct' AND v.conversation_id IS NULL
          AND excluded.tag IN ('yt_manual','tt_manual','ig_manual') THEN excluded.tag ELSE v.tag END,
        conversation_id = coalesce(v.conversation_id, excluded.conversation_id),
        issued_at = coalesce(v.issued_at, excluded.issued_at)
      RETURNING tag
    `);
    return result.rows[0]?.tag;
  } catch {
    logger.warn("Tetia visit tracking unavailable");
    return undefined;
  }
}

export function tetiaReportQuery(admins: string[], from: Date | null, to: Date | null) {
  return sql`
    SELECT v.tag, count(DISTINCT v.visitor)::int AS starts,
      count(DISTINCT v.visitor) FILTER (WHERE v.issued_at IS NOT NULL)::int AS issued,
      count(DISTINCT v.visitor) FILTER (WHERE v.opened_at IS NOT NULL)::int AS opened,
      count(DISTINCT v.visitor) FILTER (WHERE p.id IS NOT NULL)::int AS buyers,
      coalesce(sum(p.amount_rub::numeric), 0)::float8 AS revenue
    FROM tetia_visits v
    LEFT JOIN users u ON u.intro_conversation_id = v.conversation_id
    LEFT JOIN payments p ON p.session_id = u.session_id AND p.created_at >= v.started_at
      AND p.status = 'succeeded' AND p.refunded_at IS NULL AND p.currency = 'RUB'
    WHERE NOT coalesce(u.is_test, false)
      ${admins.length ? sql`AND coalesce(lower(trim(u.email)), '') NOT IN (${sql.join(admins.map(a=>sql`${a}`),sql`,`)})` : sql``}
      ${from ? sql`AND v.started_at >= ${from.toISOString()}::timestamptz` : sql``}
      ${to ? sql`AND v.started_at <= ${to.toISOString()}::timestamptz` : sql``}
    GROUP BY v.tag ORDER BY revenue DESC, starts DESC, v.tag`;
}
