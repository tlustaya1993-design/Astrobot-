import { pool } from "@workspace/db";
import { logger } from "./logger.js";

export type ModelFeature =
  | "chat"
  | "memory"
  | "title"
  | "follow_up_chips"
  | "daily_forecast"
  | "tetia_year_reading";

export type ModelUsageRow = {
  day: string;
  feature: ModelFeature;
  provider: "anthropic" | "openrouter" | "openai" | "cache";
  model: string;
  attempts: number;
  retries: number;
  failures: number;
  cacheHits: number;
  missingUsage: number;
  missingCost: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  costUsd: number | null;
};

export async function ensureModelUsageTable(db: NonNullable<typeof pool>): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS model_usage_daily (
      day date NOT NULL,
      feature text NOT NULL,
      provider text NOT NULL,
      model text NOT NULL,
      attempts bigint NOT NULL,
      retries bigint NOT NULL,
      failures bigint NOT NULL,
      cache_hits bigint NOT NULL,
      missing_usage bigint NOT NULL,
      missing_cost bigint NOT NULL,
      input_tokens bigint,
      output_tokens bigint,
      cache_read_tokens bigint,
      cache_write_tokens bigint,
      cost_usd numeric,
      PRIMARY KEY (day, feature, provider, model)
    )
  `);
}

// Like SUM, ignore missing measurements but preserve NULL when neither side
// has a measurement. A provider-reported zero is a real measurement.
export async function addModelUsage(row: ModelUsageRow): Promise<void> {
  if (!pool) return;
  try {
    await pool.query(`
      INSERT INTO model_usage_daily AS d (
        day, feature, provider, model, attempts, retries, failures, cache_hits,
        missing_usage, missing_cost, input_tokens, output_tokens,
        cache_read_tokens, cache_write_tokens, cost_usd
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      ON CONFLICT (day, feature, provider, model) DO UPDATE SET
        attempts = d.attempts + excluded.attempts,
        retries = d.retries + excluded.retries,
        failures = d.failures + excluded.failures,
        cache_hits = d.cache_hits + excluded.cache_hits,
        missing_usage = d.missing_usage + excluded.missing_usage,
        missing_cost = d.missing_cost + excluded.missing_cost,
        input_tokens = COALESCE(d.input_tokens + excluded.input_tokens, d.input_tokens, excluded.input_tokens),
        output_tokens = COALESCE(d.output_tokens + excluded.output_tokens, d.output_tokens, excluded.output_tokens),
        cache_read_tokens = COALESCE(d.cache_read_tokens + excluded.cache_read_tokens, d.cache_read_tokens, excluded.cache_read_tokens),
        cache_write_tokens = COALESCE(d.cache_write_tokens + excluded.cache_write_tokens, d.cache_write_tokens, excluded.cache_write_tokens),
        cost_usd = COALESCE(d.cost_usd + excluded.cost_usd, d.cost_usd, excluded.cost_usd)
    `, [
      row.day, row.feature, row.provider, row.model, row.attempts, row.retries,
      row.failures, row.cacheHits, row.missingUsage, row.missingCost,
      row.inputTokens, row.outputTokens, row.cacheReadTokens, row.cacheWriteTokens, row.costUsd,
    ]);
  } catch {
    // Metering must never turn a successful generation into a retry or refund.
    logger.warn("Could not persist daily model usage");
  }
}

export function recordForecastCacheHit(): Promise<void> {
  return addModelUsage({
    day: new Date().toISOString().slice(0, 10),
    feature: "daily_forecast", provider: "cache", model: "none",
    cacheHits: 1, attempts: 0, retries: 0, failures: 0, missingUsage: 0, missingCost: 0,
    inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null,
  });
}

/**
 * Inclusive UTC calendar days; null means unbounded. Attempts include SDK and
 * application retries, but not forecast cache hits. Sums cover reported values
 * only. Input excludes cache reads/writes. missingUsage counts attempts without
 * a complete input/output pair; missingCost counts those without a USD amount.
 */
export async function readModelUsage(from: Date | null, to: Date | null): Promise<ModelUsageRow[]> {
  if (!pool) throw new Error("Model usage database unavailable");
  const result = await pool.query<ModelUsageRow>(`
    SELECT to_char(day, 'YYYY-MM-DD') AS day, feature, provider, model,
      attempts::float8 AS attempts, retries::float8 AS retries, failures::float8 AS failures,
      cache_hits::float8 AS "cacheHits", missing_usage::float8 AS "missingUsage",
      missing_cost::float8 AS "missingCost", input_tokens::float8 AS "inputTokens",
      output_tokens::float8 AS "outputTokens", cache_read_tokens::float8 AS "cacheReadTokens",
      cache_write_tokens::float8 AS "cacheWriteTokens", cost_usd::float8 AS "costUsd"
    FROM model_usage_daily
    WHERE ($1::date IS NULL OR day >= $1::date) AND ($2::date IS NULL OR day <= $2::date)
    ORDER BY day, feature, provider, model
  `, [from?.toISOString().slice(0, 10) ?? null, to?.toISOString().slice(0, 10) ?? null]);
  return result.rows;
}
