import { extractJsonArrayPayload } from "./follow-up-chips-llm.js";

/** Parse memory facts from LLM output; tolerates ```json fences and prose wrappers. */
export function parseMemoryFactsFromLlm(text: string): string[] {
  const payload = extractJsonArrayPayload(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const fact = item.replace(/\s+/g, " ").trim();
    if (!fact || fact.length > 200) continue;
    const key = fact.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fact);
    if (out.length >= 3) break;
  }
  return out;
}
