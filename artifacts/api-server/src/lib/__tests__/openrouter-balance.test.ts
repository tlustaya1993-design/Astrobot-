import { describe, expect, it } from "vitest";
import {
  balanceAlertsEnabled,
  clearedAlerts,
  dueAlerts,
  formatIntroMessage,
  formatThresholdMessage,
  remainingUsd,
} from "../openrouter-balance.js";

describe("remainingUsd", () => {
  it("uses the smaller of the account and the key limit", () => {
    expect(
      remainingUsd({ totalCredits: 50, totalUsage: 29.13, limitRemaining: 20.87 }),
    ).toBeCloseTo(20.87);
  });

  it("uses the account when the key has no limit", () => {
    expect(remainingUsd({ totalCredits: 50, totalUsage: 10, limitRemaining: null })).toBe(40);
  });
});

describe("dueAlerts", () => {
  it("stays quiet above $10", () => {
    expect(dueAlerts(10.01, new Set())).toEqual([]);
  });

  it("fires $10 when the balance reaches it", () => {
    expect(dueAlerts(10, new Set())).toEqual([10]);
  });

  it("fires both thresholds when the balance jumps under $5", () => {
    expect(dueAlerts(4.2, new Set())).toEqual([10, 5]);
  });

  it("does not repeat a threshold already sent", () => {
    expect(dueAlerts(4.2, new Set([10]))).toEqual([5]);
    expect(dueAlerts(4.2, new Set([10, 5]))).toEqual([]);
  });
});

describe("clearedAlerts", () => {
  it("forgets a threshold only after the balance is topped up past it", () => {
    expect(clearedAlerts(12, new Set([0, 10, 5]))).toEqual([10, 5]);
    expect(clearedAlerts(7, new Set([0, 10, 5]))).toEqual([5]);
  });
});

describe("balanceAlertsEnabled", () => {
  const ready = {
    OPENROUTER_API_KEY: "sk-or-test",
    TELEGRAM_ADMIN_BOT_TOKEN: "token",
    TELEGRAM_ADMIN_CHAT_ID: "1",
  };

  it("runs on the prod service only", () => {
    expect(balanceAlertsEnabled({ ...ready, RAILWAY_SERVICE_NAME: "astrobot" })).toBe(true);
    expect(balanceAlertsEnabled({ ...ready, RAILWAY_SERVICE_NAME: "astrobot-dev" })).toBe(false);
  });

  it("can be forced off", () => {
    expect(
      balanceAlertsEnabled({
        ...ready,
        RAILWAY_SERVICE_NAME: "astrobot",
        OPENROUTER_BALANCE_ALERTS: "0",
      }),
    ).toBe(false);
  });

  it("needs both the OpenRouter key and the Telegram bot", () => {
    expect(balanceAlertsEnabled({ ...ready, OPENROUTER_API_KEY: "", RAILWAY_SERVICE_NAME: "astrobot" })).toBe(
      false,
    );
  });

  it("can deliver through the support notify webhook", () => {
    expect(
      balanceAlertsEnabled({
        OPENROUTER_API_KEY: "sk-or-test",
        SUPPORT_N8N_NOTIFY_URL: "https://example.test/notify",
        RAILWAY_SERVICE_NAME: "astrobot",
      }),
    ).toBe(true);
  });

  it("can send to the owner chat when the admin chat is unset", () => {
    expect(
      balanceAlertsEnabled({
        OPENROUTER_API_KEY: "sk-or-test",
        TELEGRAM_ADMIN_BOT_TOKEN: "token",
        SUPPORT_OWNER_CHAT_ID: "1",
        RAILWAY_SERVICE_NAME: "astrobot",
      }),
    ).toBe(true);
  });
});

describe("messages", () => {
  it("names the live remainder and both thresholds", () => {
    expect(formatIntroMessage(20.87)).toContain("$20.87");
    expect(formatIntroMessage(20.87)).toContain("$10");
    expect(formatIntroMessage(20.87)).toContain("$5");
    expect(formatThresholdMessage(10, 9.4)).toContain("$9.40");
    expect(formatThresholdMessage(5, 4.2)).toContain("порог $5");
  });
});
