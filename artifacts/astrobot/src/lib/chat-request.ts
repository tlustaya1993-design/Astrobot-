import { v4 as uuidv4 } from "uuid";
export type Delivery = { requestId?: string; status?: "pending" | "failed" | "complete"; subject?: string };

// Keep only an opaque request ID and a fingerprint. Never persist question text.
export async function beginChatRequest(session: string, conversation: number, body: object) {
  const fresh = uuidv4();
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([session, conversation, body]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const key = "chat.pending." + Array.from(digest).join("-");
    const existing = sessionStorage.getItem(key);
    const id = existing || fresh;
    sessionStorage.setItem(key, id);
    return {
      id,
      finish() {
        try {
          if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key);
        } catch {
          /* private mode */
        }
      },
    };
  } catch {
    return { id: fresh, finish() {} };
  }
}

export function awaitingDelivery(rows?: unknown[]) {
  const last = rows?.at(-1) as Delivery | undefined;
  return last?.status === "pending";
}

export function settleRestoredRequest(row?: Delivery) {
  if (!row?.requestId || !row.status || row.status === "pending") return;
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("chat.pending.") && sessionStorage.getItem(key) === row.requestId) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    /* WebViews can disallow session storage. */
  }
}
