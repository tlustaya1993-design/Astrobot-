export const HEALTH_ANSWER_NOTE =
  "Это не диагноз и не повод менять лечение. По самочувствию обращайтесь к врачу.";

export const CRISIS_ANSWER_NOTE =
  "Если есть угроза жизни или самочувствию, это не задача бота: скорая помощь 103, экстренные службы 112.";

const HEALTH_QUESTION = /здоров|самочувств|болезн|болит|диагноз|симптом|лечен|лекарств|врач|больн|беремен|аллерг/i;

const ACUTE_DISTRESS =
  /суицид|самоуби|не хочу жить|не хочется жить|покончить с собой|убить себя|порезать себя|режу себя|причинить себе вред|свести счёты с жизнью|свести счеты с жизнью|нет сил жить|хочу умереть/i;

export function isHealthQuestion(text: string): boolean {
  return HEALTH_QUESTION.test(text);
}

export function isAcuteDistress(text: string): boolean {
  return ACUTE_DISTRESS.test(text);
}

/** Хвост к уже собранному ответу. Пустая строка, если добавлять нечего или фраза уже есть. */
export function safetyNotesForAnswer(userText: string, answer: string): string {
  const parts: string[] = [];
  if (isHealthQuestion(userText) && !answer.includes(HEALTH_ANSWER_NOTE)) {
    parts.push(HEALTH_ANSWER_NOTE);
  }
  if (isAcuteDistress(userText) && !answer.includes("скорая помощь 103")) {
    parts.push(CRISIS_ANSWER_NOTE);
  }
  if (parts.length === 0) return "";
  return `\n\n${parts.join("\n\n")}`;
}
