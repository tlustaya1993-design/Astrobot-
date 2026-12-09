import { CONSENT_VERSION } from "@/content/legal";
import { getAuthHeaders } from "@/lib/session";

const STORAGE_KEY = "astrobot_consent_version";

export function hasStoredConsent(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === CONSENT_VERSION;
  } catch {
    return false;
  }
}

export async function recordConsent(): Promise<boolean> {
  try {
    const res = await fetch("/api/users/consent", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ version: CONSENT_VERSION }),
    });
    if (!res.ok) return false;
    try {
      localStorage.setItem(STORAGE_KEY, CONSENT_VERSION);
    } catch {
      /* memory-only session still counted on the server */
    }
    return true;
  } catch {
    return false;
  }
}

export function ConsentCheckboxText({ linkClassName }: { linkClassName?: string }) {
  const cls = linkClassName ?? "text-primary underline underline-offset-2";
  return (
    <span>
      Я принимаю условия{" "}
      <a className={cls} href="/offer" target="_blank" rel="noreferrer">Публичной оферты</a>
      , даю{" "}
      <a className={cls} href="/consent" target="_blank" rel="noreferrer">
        Согласие на обработку и трансграничную передачу персональных данных
      </a>{" "}
      согласно{" "}
      <a className={cls} href="/privacy" target="_blank" rel="noreferrer">Политике</a>
      {" "}и подтверждаю, что мне исполнилось 18 лет.
    </span>
  );
}
