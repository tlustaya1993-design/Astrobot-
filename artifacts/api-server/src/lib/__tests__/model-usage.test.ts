import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pool } from "@workspace/db";
import { meteredClaudeMessage, meteredClaudeStream, meteredOpenAIStream } from "../metered-model.js";
import { addModelUsage, ensureModelUsageTable, readModelUsage, recordForecastCacheHit } from "../model-usage.js";

const query = vi.hoisted(() => vi.fn());
vi.mock("@workspace/db", () => ({ pool: { query } }));
vi.mock("../logger.js", () => ({ logger: { warn: vi.fn() } }));

const http = vi.fn<typeof fetch>();
const request = {
  model: "claude-alias",
  max_tokens: 20,
  messages: [{ role: "user" as const, content: "private question" }],
};

function sse(events: { type?: string; [key: string]: unknown }[]): Response {
  const body = events.map((event) =>
    `${event.type ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`,
  ).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

async function drain(stream: AsyncIterable<unknown>) {
  for await (const _ of stream) { /* exercise the real SDK iterators */ }
}

describe("model usage (in-memory PostgreSQL and stubbed SDK transport)", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    query.mockImplementation((text: string, params?: unknown[]) => db.query(text, params));
    await ensureModelUsageTable(pool!);
    await ensureModelUsageTable(pool!);
    vi.stubGlobal("fetch", http);
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://anthropic.invalid");
    vi.stubEnv("OPENROUTER_BASE_URL", "https://router.invalid");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_API_KEY", "test");
    vi.stubEnv("AI_INTEGRATIONS_OPENAI_BASE_URL", "https://openai.invalid");
  }, 30_000);

  beforeEach(async () => {
    await db.exec("TRUNCATE model_usage_daily");
    query.mockClear();
    http.mockReset();
    vi.stubEnv("OPENROUTER_API_KEY", "");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.close();
  });

  it("keeps only aggregate metadata and distinguishes real zero, missing and partial sums", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    const response = {
      id: "private-id", model: "anthropic/claude-real",
      content: [{ type: "text", text: "private answer" }],
    };
    http.mockResolvedValueOnce(Response.json(response));
    await meteredClaudeMessage("memory", request);
    expect(await readModelUsage(null, null)).toMatchObject([{
      feature: "memory", provider: "openrouter", model: response.model,
      attempts: 1, missingUsage: 1, missingCost: 1,
      inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null,
    }]);
    const usage = { input_tokens: 4, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 0, cost: 0 };
    http.mockResolvedValueOnce(Response.json({ ...response, usage }))
      .mockResolvedValueOnce(Response.json({ ...response, usage }))
      .mockResolvedValueOnce(Response.json(response));
    await Promise.all([meteredClaudeMessage("memory", request), meteredClaudeMessage("memory", request)]);
    await meteredClaudeMessage("memory", request);
    expect(await readModelUsage(null, null)).toMatchObject([{
      attempts: 4, failures: 0, missingUsage: 2, missingCost: 2,
      inputTokens: 8, outputTokens: 4, cacheReadTokens: 6, cacheWriteTokens: 0, costUsd: 0,
    }]);
    expect(JSON.stringify(query.mock.calls)).not.toContain("private");
  });

  it("counts SDK and application retries; cumulative Claude deltas overwrite initial usage", async () => {
    http.mockResolvedValueOnce(sse([
      { type: "error", error: { type: "overloaded_error", message: "provider overloaded" } },
    ]));
    await expect(drain(meteredClaudeStream(request, 0))).rejects.toThrow();
    http.mockResolvedValueOnce(Response.json({ error: "rate limit" }, {
      status: 429, headers: { "retry-after-ms": "1" },
    })).mockResolvedValueOnce(sse([
      { type: "message_start", message: { model: "claude-real", content: [], usage: {
        input_tokens: 25, output_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 4,
      } } },
      { type: "message_delta", delta: {}, usage: { output_tokens: 3 } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7, cost: "0.000123" } },
      { type: "message_stop" },
    ]));
    await drain(meteredClaudeStream(request, 1));
    expect(http).toHaveBeenCalledTimes(3);
    expect(await readModelUsage(null, null)).toMatchObject([
      { model: "claude-alias", attempts: 2, retries: 1, failures: 2, missingUsage: 2, missingCost: 2, inputTokens: null },
      { model: "claude-real", provider: "anthropic", feature: "chat", attempts: 1, retries: 1, failures: 0,
        inputTokens: 25, outputTokens: 7, cacheReadTokens: 4, cacheWriteTokens: 10, costUsd: 0.000123 },
    ]);
  });

  it("separates features and providers and rejects malformed measurements", async () => {
    const invalid = { model: "private text", usage: { input_tokens: -1, output_tokens: 0.5, cost: " " } };
    http.mockImplementation(async () => Response.json(invalid));
    await meteredClaudeMessage("daily_forecast", request);
    await meteredClaudeMessage("follow_up_chips", request);
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    await meteredClaudeMessage("daily_forecast", request);
    await meteredClaudeMessage("tetia_year_reading", request);
    const rows = await readModelUsage(null, null);
    expect(rows).toMatchObject([
      { feature: "daily_forecast", provider: "anthropic" },
      { feature: "daily_forecast", provider: "openrouter" },
      { feature: "follow_up_chips", provider: "anthropic" },
      { feature: "tetia_year_reading", provider: "openrouter" },
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        model: request.model, attempts: 1, missingUsage: 1, missingCost: 1,
        inputTokens: null, outputTokens: null, costUsd: null,
      });
    }
  });

  it("retains known input on a broken stream without treating provisional output as final", async () => {
    http.mockResolvedValueOnce(sse([
      { type: "message_start", message: { model: "claude-real", content: [], usage: { input_tokens: 8, output_tokens: 0 } } },
      { type: "error", error: { type: "overloaded_error", message: "provider overloaded" } },
    ]));
    await expect(drain(meteredClaudeStream(request, 0))).rejects.toThrow();
    expect(await readModelUsage(null, null)).toMatchObject([{
      attempts: 1, failures: 1, retries: 0, missingUsage: 1, inputTokens: 8, outputTokens: null, costUsd: null,
    }]);
  });

  it("requests the OpenAI usage-only chunk, excludes cached tokens from input and handles absent usage", async () => {
    const params = { ...request, model: "gpt-alias", stream: true as const };
    const chunk = { model: "gpt-real", choices: [{ delta: { content: "private answer" } }] };
    http.mockResolvedValueOnce(sse([
      chunk, { model: chunk.model, choices: [], usage: {
        prompt_tokens: 100, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 30 },
      } },
    ])).mockResolvedValueOnce(sse([chunk]));
    await drain(meteredOpenAIStream(params, 0));
    await drain(meteredOpenAIStream(params, 0));
    expect(JSON.parse(String(http.mock.calls[0]?.[1]?.body)).stream_options.include_usage).toBe(true);
    expect(await readModelUsage(null, null)).toMatchObject([{
      provider: "openai", model: chunk.model, attempts: 2, missingUsage: 1, missingCost: 2,
      inputTokens: 70, cacheReadTokens: 30, cacheWriteTokens: null, outputTokens: 12, costUsd: null,
    }]);
  });

  it("counts cached forecasts separately and filters by inclusive UTC day", async () => {
    await recordForecastCacheHit();
    const [hit] = await readModelUsage(null, null);
    expect(hit).toMatchObject({
      feature: "daily_forecast", provider: "cache", model: "none", attempts: 0, cacheHits: 1,
      missingUsage: 0, missingCost: 0, inputTokens: null, outputTokens: null, costUsd: null,
    });
    await addModelUsage({ ...hit, day: "2001-01-01" });
    await addModelUsage({ ...hit, day: "2001-01-02" });
    const date = new Date("2001-01-02T02:00:00+03:00");
    expect(await readModelUsage(date, date)).toEqual([{ ...hit, day: "2001-01-01" }]);
    expect(await readModelUsage(new Date("2001-01-02"), null)).toHaveLength(2);
    expect(await readModelUsage(null, new Date("2001-01-02"))).toHaveLength(2);
  });

  it("does not fail the product call or trigger a retry when persistence fails", async () => {
    query.mockRejectedValueOnce(new Error("unavailable"));
    http.mockResolvedValueOnce(Response.json({ model: "claude-real", content: [] }));
    await expect(meteredClaudeMessage("title", request)).resolves.toMatchObject({ model: "claude-real" });
    expect(http).toHaveBeenCalledTimes(1);
  });
});
