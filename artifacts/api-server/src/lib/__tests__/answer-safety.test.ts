import { describe, expect, it } from "vitest";
import {
  CRISIS_ANSWER_NOTE,
  HEALTH_ANSWER_NOTE,
  safetyNotesForAnswer,
} from "../answer-safety.js";

describe("safetyNotesForAnswer", () => {
  it("adds the health note for a health question", () => {
    const notes = safetyNotesForAnswer("Что у этого человека по здоровью?", "По карте 6-й дом спокоен.");
    expect(notes).toContain(HEALTH_ANSWER_NOTE);
    expect(notes).not.toContain(CRISIS_ANSWER_NOTE);
  });

  it("does not duplicate a health note the model already wrote", () => {
    const answer = `Разбор.\n\n${HEALTH_ANSWER_NOTE}`;
    expect(safetyNotesForAnswer("Как здоровье?", answer)).toBe("");
  });

  it("adds the emergency line for acute distress and skips ordinary heaviness", () => {
    expect(safetyNotesForAnswer("Не хочу жить", "Я рядом.")).toContain(CRISIS_ANSWER_NOTE);
    expect(safetyNotesForAnswer("Мне тяжело. Что может помочь?", "Период плотный.")).toBe("");
    expect(safetyNotesForAnswer("Когда я умру по карте?", "Карта не называет дату.")).toBe("");
  });
});
