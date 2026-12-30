import { createHash, randomUUID } from "node:crypto";
import type { ChatContext, Message } from "@workspace/db";
import type { ForecastAnchor } from "./forecast.js";

const body =
  /солнц|лун[аеуы]|меркури|венер|марс|юпитер|сатурн|уран|нептун|плутон|хирон|лилит|асцендент|куспид|соляр|транзит|натал|планет/i;
const position =
  /[°℞☌☍△□⚹]|(?:\d+|перв\w*|втор\w*)[-\sа-яё]*дом|овн[ае]|овен|телец|тельц|близнец|раке|льве|деве|весах|скорпион|стрелец|стрельц|козерог|водоле|рыбах|ретроград|аспект|оппозиц|соединени|квадрат|трин|секстил/i;
const date = /\d{4}[-–./]|\d{1,2}[./]\d{1,2}|\d+\s+(?:янв|фев|мар|апр|ма[яй]|ию[нл]|авг|сен|окт|ноя|дек)/i;

export function contextText(text: string, origin: "user" | "assistant" | "memory") {
  return text
    .split(/(?<!\d[.])(?<=[.!?;])\s+|\n+/)
    .map((line) => {
      const technical = body.test(line) && (position.test(line) || date.test(line) || /\d{4}/.test(line));
      const generated =
        origin !== "user" &&
        (/✦|[°℞☌☍△□⚹]|\d+[- ]?(?:й|м|ом)?\s*дом[аеу]?|(?:трин|секстил|ретроград|куспид)/i.test(line) ||
          (body.test(line) &&
            /\d|находит|стоит|располож|знак|дом[аеу]? |возврат|период|градус/i.test(line)) ||
          /пересчита|согласно карте|по карте|указани[ея] карты|(?:\d+)[-– ]?й дом/i.test(line) ||
          (date.test(line) && !/родил|рождени/i.test(line)));
      if (!technical && !generated) return line;
      // Keep an interpretation following the factual part of a structured line.
      const meaning = line.split("→").at(1)?.trim();
      if (meaning && !body.test(meaning) && !position.test(meaning) && !date.test(meaning)) return meaning;
      // Keep the ordinal for follow-ups about numbered points, never a stale position.
      return line.match(/^\s*\d+[.)]\s+/)?.[0] ?? "";
    })
    .join("\n")
    .trim()
    .slice(0, 2500);
}

export function personalMemory(text: string) {
  const clean = contextText(text, "memory");
  if (!clean || /гарантирован|неизбеж|предстоит|предсказан|точно будет/i.test(clean)) return "";
  return `Непроверенная запись памяти (не данные карты): ${clean}`;
}

export function scopedHistory(rows: Message[], subject: string, switched: boolean) {
  const result: Message[] = [];
  // Once there is evidence of a contact in this thread, unattributed legacy
  // messages cannot safely be assigned to self on a later profile switch.
  const legacySelf =
    !switched &&
    subject === "subject:self" &&
    !rows.some((row) => (row.chatContext?.subject ?? row.messageType)?.startsWith("subject:contact:"));
  let scope: string | null = null;
  for (const row of rows) {
    if (row.role === "user")
      scope = row.chatContext?.subject ?? (row.messageType?.startsWith("subject:") ? row.messageType : null);
    const bound = row.chatContext?.subject ?? scope;
    if (bound ? bound !== subject : !legacySelf) continue;
    if (row.chatContext && row.chatContext.status !== "complete") continue;
    if (row.role === "user" || row.role === "assistant") result.push(row);
  }
  return result;
}

export function dialogue(rows: Message[], question: string) {
  const turns: { role: "user" | "assistant"; content: string }[] = [];
  for (const row of rows.slice(-20)) {
    const role = row.role === "assistant" ? "assistant" : "user";
    const clean = contextText(row.content, role);
    if (!clean) continue;
    if (role === "assistant" && !turns.length)
      turns.push({ role: "user", content: "Продолжаем предыдущий разбор." });
    const label =
      role === "assistant"
        ? "Предыдущая интерпретация, не расчёт"
        : clean.includes("?")
          ? "Вопрос"
          : /если|возможно|кажется/i.test(clean)
            ? "Гипотеза пользователя"
            : "Слова пользователя";
    turns.push({ role, content: `[${label}] ${clean}` });
  }
  turns.push({ role: "user", content: question });
  return turns;
}

export function requestContext(
  requestId: string | undefined,
  subject: string,
  extended: boolean,
  profiles: unknown[],
  method: string,
  forecast?: ForecastAnchor,
): ChatContext {
  const profileVersion = createHash("sha256")
    .update(JSON.stringify([subject, ...profiles]))
    .digest("hex");
  return {
    requestId: requestId ?? randomUUID(),
    subject,
    extended,
    profileVersion,
    method,
    year: forecast?.year,
    asOf: (forecast?.asOf ?? new Date()).toISOString(),
    until: forecast?.until,
    calculationId: randomUUID(),
    status: "pending",
  };
}
