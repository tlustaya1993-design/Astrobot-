import { sql, type SQL } from "drizzle-orm";

export type AudienceRow = {
  segment: "guest" | "registered" | "tetia" | "team" | "unknown" | "total";
  userMessages: number;
  activeProfiles: number;
  chatDays: number;
  profileDays: number;
  gross: number;
  paymentsCount: number;
  refunded: number;
  refundsCount: number;
  revenue: number;
  succeededCount: number;
  succeededRefunded: number;
};

export function audienceReportQuery(adminEmails: string[], from: Date | null, to: Date | null) {
  const inRange = (column: SQL) => sql`
    ${from ? sql`AND ${column} >= ${from.toISOString()}::timestamptz` : sql``}
    ${to ? sql`AND ${column} <= ${to.toISOString()}::timestamptz` : sql``}`;
  const isAdmin = adminEmails.length
    ? sql`lower(trim(u.email)) IN (${sql.join(adminEmails.map(email => sql`${email}`), sql`, `)})`
    : sql`false`;

  // Stack activity and sales, never join them to one another: one payment must
  // count once however many conversations or active days its owner has.
  return sql`
    WITH facts AS (
      SELECT c.session_id, (m.created_at AT TIME ZONE 'UTC')::date AS day,
             count(*) AS messages, NULL::numeric AS amount, NULL::text AS status,
             false AS refunded
      FROM messages m
      LEFT JOIN conversations c ON c.id = m.conversation_id
      WHERE m.role = 'user' ${inRange(sql`m.created_at`)}
      GROUP BY 1, 2
      UNION ALL
      SELECT p.session_id, NULL, 0, p.amount_rub::numeric, p.status,
             p.status = 'refunded' OR p.refunded_at IS NOT NULL
      FROM payments p
      WHERE p.status IN ('succeeded', 'refunded') ${inRange(sql`p.created_at`)}
    ), classified AS (
      SELECT f.*, u.id AS profile_id,
        CASE
          WHEN u.id IS NULL THEN 'unknown'
          WHEN u.is_test OR ${isAdmin} THEN 'team'
          WHEN u.source = 'tetia' THEN 'tetia'
          WHEN nullif(trim(u.email), '') IS NOT NULL THEN 'registered'
          ELSE 'guest'
        END AS segment
      FROM facts f
      LEFT JOIN users u ON u.session_id = f.session_id
    ), segments(segment, position) AS (
      VALUES ('guest', 1), ('registered', 2), ('tetia', 3), ('team', 4), ('unknown', 5)
    )
    SELECT coalesce(s.segment, 'total') AS segment,
           coalesce(sum(messages), 0)::int AS "userMessages",
           count(DISTINCT profile_id) FILTER (WHERE day IS NOT NULL)::int AS "activeProfiles",
           count(DISTINCT day)::int AS "chatDays",
           count(profile_id) FILTER (WHERE day IS NOT NULL)::int AS "profileDays",
           coalesce(sum(amount), 0)::float8 AS gross,
           count(amount)::int AS "paymentsCount",
           coalesce(sum(amount) FILTER (WHERE refunded), 0)::float8 AS refunded,
           count(*) FILTER (WHERE refunded)::int AS "refundsCount",
           coalesce(sum(amount) FILTER (WHERE NOT refunded), 0)::float8 AS revenue,
           count(*) FILTER (WHERE status = 'succeeded')::int AS "succeededCount",
           coalesce(sum(amount) FILTER (WHERE status = 'succeeded' AND refunded), 0)::float8 AS "succeededRefunded"
    FROM segments s
    LEFT JOIN classified USING (segment)
    GROUP BY ROLLUP (s.segment)
    ORDER BY grouping(s.segment), min(s.position)
  `;
}

export function financeReport(rows: AudienceRow[]) {
  const total = rows.find(row => row.segment === "total");
  if (!total) throw new Error("Missing audience total");
  // Preserve /finance's original succeeded-only contract. The separate report
  // also counts payments explicitly transitioned to status='refunded'.
  return {
    revenue: total.revenue,
    refunded: total.succeededRefunded,
    paymentsCount: total.succeededCount,
    audience: rows,
  };
}
