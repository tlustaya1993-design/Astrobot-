import {
  hasClaudeProvider,
  isOpenRouterProvider,
  resolveClaudeModelId,
} from "@workspace/integrations-anthropic-ai";
import { meteredClaudeMessage } from "./metered-model.js";
import { logger } from "./logger.js";
import { ensureYearReadingFootnote, yearReadingFootnote } from "./tetia-intake.js";
import { FREE_REQUESTS_LIMIT } from "./billing-policy.js";
import {
  safeBuildSystemPrompt,
  type ForecastAnchor,
} from "../routes/openai/conversations.js";

const CHAT_MODEL = resolveClaudeModelId(
  process.env.ANTHROPIC_CHAT_MODEL?.trim() ||
    (isOpenRouterProvider() ? "anthropic/claude-sonnet-4.5" : "claude-sonnet-4-6"),
);

export const TETIA_FORECAST_YEAR = 2027;

const YEAR_REQUEST = `Собери персональный разбор 2027 года по расчётам в профиле: натал, дирекции и прогрессии на 2027, соляр 2027 и транзиты на опорную дату.

Пиши в своём обычном тоне АстроБота: нейтрально, аналитически, педантично. Без лирики, без обращения «милая» и без чужого разговорного стиля.

Формат обычного ответа: 2–4 смысловых абзаца с короткими жирными заголовками и компактный блок ✦.

В самом конце одна короткая техническая приписка: `;

export function tetiaForecastAnchor(year = TETIA_FORECAST_YEAR): ForecastAnchor {
  return { year, asOf: new Date(Date.UTC(year, 0, 1, 12, 0, 0)) };
}

type ReadingProfile = {
  name?: string | null;
  birthDate?: string | null;
  birthTime?: string | null;
  birthPlace?: string | null;
  birthLat?: number | null;
  birthLng?: number | null;
  birthTimeUnknown?: boolean | null;
  freeRequestsLimit?: number | null;
};

export async function generateTetiaYearReading(profile: ReadingProfile): Promise<string> {
  if (!hasClaudeProvider()) {
    throw new Error("LLM_UNAVAILABLE");
  }

  const limit = profile.freeRequestsLimit ?? FREE_REQUESTS_LIMIT;
  const timeNote = profile.birthTimeUnknown
    ? "\n\nВремя рождения неизвестно: в расчёте стоит 12:00. В начале коротко скажи, что дома и часовые тайминги из-за этого приблизительные. Не выдавай их за точный факт."
    : "";

  const system = safeBuildSystemPrompt(
    profile,
    null,
    [],
    false,
    [],
    null,
    false,
    false,
    null,
    tetiaForecastAnchor(),
  );

  const response = await meteredClaudeMessage("tetia_year_reading", {
    model: CHAT_MODEL,
    max_tokens: 8192,
    temperature: 0.2,
    system,
    messages: [{ role: "user", content: YEAR_REQUEST + yearReadingFootnote(limit) + timeNote }],
  });

  const block = response.content.find((part) => part.type === "text");
  const text = block && block.type === "text" ? block.text.trim() : "";
  if (!text) {
    logger.error({ model: CHAT_MODEL }, "Tetia year reading returned empty text");
    throw new Error("LLM_EMPTY");
  }
  return ensureYearReadingFootnote(text, limit);
}
