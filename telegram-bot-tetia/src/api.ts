export async function recordStart(telegramId: number, tag: string): Promise<string | undefined> {
  const url = process.env.ASTROBOT_API_URL?.trim().replace(/\/+$/, "");
  const secret = process.env.BOT_API_SECRET?.trim();
  if (!url || !secret) return;
  try {
    const res = await fetch(url + "/api/integrations/tetia-start", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + secret },
      body: JSON.stringify({ telegram_id: String(telegramId), tag }),
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) return ((await res.json()) as { tag?: string }).tag;
  } catch {
    console.warn("Start tracking unavailable");
  }
}

export type OnboardingResult =
  | { ok: true; redirectUrl: string }
  | { ok: false; code: string; error: string };

export async function requestYearReading(input: {
  apiUrl: string;
  secret: string;
  telegramId: number;
  tag?: string;
  username?: string;
  firstName?: string;
  birthDate: string;
  birthTime: string | null;
  birthCity: string;
}): Promise<OnboardingResult> {
  const response = await fetch(`${input.apiUrl.replace(/\/+$/, "")}/api/integrations/tetia-onboarding`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.secret}`,
    },
    body: JSON.stringify({
      telegram_id: String(input.telegramId),
      tag: input.tag,
      username: input.username ?? null,
      first_name: input.firstName ?? null,
      birth_date: input.birthDate,
      birth_time: input.birthTime,
      birth_city: input.birthCity,
    }),
    signal: AbortSignal.timeout(120_000),
  });

  let payload: { success?: boolean; redirect_url?: string; code?: string; error?: string } = {};
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    payload = {};
  }

  if (response.ok && payload.success && payload.redirect_url) {
    return { ok: true, redirectUrl: payload.redirect_url };
  }

  return {
    ok: false,
    code: payload.code || `HTTP_${response.status}`,
    error: payload.error || "Не удалось передать данные",
  };
}
