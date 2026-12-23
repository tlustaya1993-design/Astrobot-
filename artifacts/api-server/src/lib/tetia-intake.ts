import { NEW_WEB_FREE_LIMIT } from "@workspace/db/schema";

export function yearReadingFootnote(limit: number) {
  const plural = new Intl.PluralRules("ru").select(limit);
  const freeRequests = plural === "one" ? "бесплатный запрос"
    : plural === "few" ? "бесплатных запроса" : "бесплатных запросов";
  return `Разбор подготовлен на основе базовых транзитов 2027 года. Чтобы уточнить конкретные даты, сферы и вопросы, в этом чате ${plural === "one" ? "доступен" : "доступны"} ${limit} ${freeRequests}.`;
}

export function ensureYearReadingFootnote(text: string, limit = NEW_WEB_FREE_LIMIT): string {
  const trimmed = text.trim();
  if (new RegExp(`\\b${limit}\\s+бесплатн`, "i").test(trimmed)) return trimmed;
  return `${trimmed}\n\n${yearReadingFootnote(limit)}`;
}

export class TetiaIntakeError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "TetiaIntakeError";
  }
}

/** YYYY-MM-DD или ДД.ММ.ГГГГ → YYYY-MM-DD. Некалендарные даты отклоняются. */
export function parseBirthDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s);
  let year: number;
  let month: number;
  let day: number;
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dmy) {
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  } else {
    return null;
  }
  const thisYear = new Date().getFullYear();
  if (year < 1900 || year > thisYear) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** null или пустая строка — время неизвестно, в карте 12:00. */
export function parseBirthTime(raw: unknown): { time: string; unknown: boolean } | null {
  if (raw === null || raw === undefined) return { time: "12:00", unknown: true };
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return { time: "12:00", unknown: true };
  const match = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return {
    time: `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    unknown: false,
  };
}

export function normalizeTelegramId(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return String(Math.trunc(raw));
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!/^\d{1,20}$/.test(s)) return null;
  return s;
}

type NominatimHit = {
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: Record<string, string | undefined>;
};

function cityLabel(hit: NominatimHit, fallback: string): string {
  const addr = hit.address ?? {};
  const place =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.hamlet ||
    addr.municipality ||
    fallback;
  const country = addr.country;
  return [place, country].filter(Boolean).join(", ").slice(0, 180);
}

export async function geocodeBirthCity(
  city: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ label: string; lat: number; lng: number }> {
  const query = city.trim();
  if (query.length < 2 || query.length > 120) {
    throw new TetiaIntakeError(
      "CITY_NOT_FOUND",
      "Город не найден. Укажите ближайший крупный город.",
      422,
    );
  }

  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&addressdetails=1`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "Accept-Language": "ru,en",
        "User-Agent": "AstroBot/tetia-onboarding",
      },
    });
  } catch {
    throw new TetiaIntakeError("GEOCODER_UNAVAILABLE", "Сервис геокодирования недоступен", 502);
  }
  if (!res.ok) {
    throw new TetiaIntakeError("GEOCODER_UNAVAILABLE", "Сервис геокодирования недоступен", 502);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new TetiaIntakeError("GEOCODER_UNAVAILABLE", "Сервис геокодирования недоступен", 502);
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new TetiaIntakeError(
      "CITY_NOT_FOUND",
      "Город не найден. Укажите ближайший крупный город.",
      422,
    );
  }

  const hit = data[0] as NominatimHit;
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new TetiaIntakeError(
      "CITY_NOT_FOUND",
      "Город не найден. Укажите ближайший крупный город.",
      422,
    );
  }
  return { label: cityLabel(hit, query), lat, lng };
}
