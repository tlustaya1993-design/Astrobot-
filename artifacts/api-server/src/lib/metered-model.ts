import { anthropic, isOpenRouterProvider } from "@workspace/integrations-anthropic-ai";
import type { openai } from "@workspace/integrations-openai-ai-server";
import { addModelUsage, type ModelFeature, type ModelUsageRow } from "./model-usage.js";

type ClaudeMessage = Parameters<typeof anthropic.messages.create>[0] & { stream?: false };
type ClaudeStream = Parameters<typeof anthropic.messages.stream>[0];
type OpenAIStream = Parameters<typeof openai.chat.completions.create>[0] & { stream: true };

function modelId(value: unknown): string | null {
  return typeof value === "string" && /^[\w./:+@-]{1,200}$/.test(value) ? value : null;
}

function tokens(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function usd(value: unknown): number | null {
  if (typeof value === "string" && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) value = Number(value);
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

// A separate instance per SDK invocation. Only scalar counters and model IDs
// survive observation; never retain messages, errors or request/response IDs.
class ModelMeter {
  private row: ModelUsageRow;
  private sent = false;
  private writes: Promise<void>[] = [];

  constructor(
    feature: ModelFeature,
    model: string,
    isRetry = false,
    provider: ModelUsageRow["provider"] = isOpenRouterProvider() ? "openrouter" : "anthropic",
  ) {
    this.row = {
      day: new Date().toISOString().slice(0, 10),
      feature, provider, model: modelId(model) ?? "unknown",
      attempts: 1, retries: Number(isRetry), failures: 0, cacheHits: 0,
      missingUsage: 0, missingCost: 0,
      inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null,
    };
  }

  // Both SDKs use global fetch by default. Count their transparent retries
  // without changing retry/backoff policy or touching the shared clients.
  fetch: typeof fetch = (input, init) => {
    if (this.sent) {
      // The SDK discarded the preceding failed response. No usage was exposed.
      this.save(true);
      this.row.retries = 1;
    }
    this.sent = true;
    this.row.day = new Date().toISOString().slice(0, 10);
    return fetch(input, init);
  };

  // Streaming usage is cumulative, not a sequence of increments. Anthropic
  // message_start reports a provisional output count, not the final total.
  observe(payload: unknown, initial = false): void {
    const data = fields(payload);
    const usage = fields(data.usage);
    const row = this.row;
    row.model = modelId(data.model) ?? row.model;
    row.costUsd = usd(usage.cost) ?? usd(usage.cost_usd) ?? usd(data.cost_usd) ?? usd(data.cost) ?? row.costUsd;
    if (row.provider === "openai") {
      const details = fields(usage.prompt_tokens_details);
      const prompt = tokens(usage.prompt_tokens);
      row.cacheReadTokens = tokens(details.cached_tokens) ?? row.cacheReadTokens;
      row.cacheWriteTokens = tokens(details.cache_write_tokens) ?? row.cacheWriteTokens;
      // OpenAI prompt_tokens includes cached tokens; Anthropic input_tokens does not.
      if (prompt !== null) {
        row.inputTokens = tokens(prompt - (row.cacheReadTokens ?? 0) - (row.cacheWriteTokens ?? 0));
      }
      row.outputTokens = tokens(usage.completion_tokens) ?? row.outputTokens;
    } else {
      row.inputTokens = tokens(usage.input_tokens) ?? row.inputTokens;
      if (!initial) row.outputTokens = tokens(usage.output_tokens) ?? row.outputTokens;
      row.cacheReadTokens = tokens(usage.cache_read_input_tokens) ?? row.cacheReadTokens;
      row.cacheWriteTokens = tokens(usage.cache_creation_input_tokens) ?? row.cacheWriteTokens;
    }
  }

  private save(failed: boolean): void {
    const row = this.row;
    this.writes.push(addModelUsage({
      ...row,
      failures: Number(failed),
      missingUsage: Number(row.inputTokens === null || row.outputTokens === null),
      missingCost: Number(row.costUsd === null),
    }));
  }

  async finish(failed: boolean): Promise<void> {
    // Configuration errors before any HTTP attempt aren't model usage.
    if (this.sent) this.save(failed);
    await Promise.all(this.writes);
  }
}

export async function meteredClaudeMessage(feature: Exclude<ModelFeature, "chat">, params: ClaudeMessage) {
  const meter = new ModelMeter(feature, params.model);
  let failed = true;
  try {
    const response = await anthropic.withOptions({ fetch: meter.fetch }).messages.create(params);
    meter.observe(response);
    failed = false;
    return response;
  } finally {
    await meter.finish(failed);
  }
}

export async function* meteredClaudeStream(params: ClaudeStream, retry: number, signal?: AbortSignal) {
  const meter = new ModelMeter("chat", params.model, retry > 0);
  let failed = true;
  try {
    const stream = anthropic.withOptions({ fetch: meter.fetch }).messages.stream(params, { signal });
    for await (const event of stream) {
      if (event.type === "message_start") meter.observe(event.message, true);
      if (event.type === "message_delta" || event.type === "message_stop") meter.observe(event);
      yield event;
    }
    failed = false;
  } finally {
    await meter.finish(failed);
  }
}

export async function* meteredOpenAIStream(params: OpenAIStream, retry: number, signal?: AbortSignal) {
  const { openai } = await import("@workspace/integrations-openai-ai-server");
  const meter = new ModelMeter("chat", params.model, retry > 0, "openai");
  let failed = true;
  try {
    const stream = await openai.withOptions({ fetch: meter.fetch }).chat.completions.create({
      ...params,
      stream_options: { ...params.stream_options, include_usage: true },
    }, { signal });
    for await (const chunk of stream) {
      meter.observe(chunk);
      yield chunk;
    }
    failed = false;
  } finally {
    await meter.finish(failed);
  }
}
