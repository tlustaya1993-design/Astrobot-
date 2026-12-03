import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, ChevronDown, LifeBuoy, Loader2, Plus, Send } from "lucide-react";
import { getAuthHeaders, getSessionId } from "@/lib/session";

type TicketListItem = {
  id: number;
  publicId: string;
  status: string;
  description: string;
  bridgeOpen: boolean;
  createdAt: string;
  updatedAt: string;
};

type SupportMessage = {
  id: number;
  role: string;
  content: string;
  source: string;
  createdAt: string;
};

type TicketDetail = TicketListItem & {
  expectedBehavior?: string | null;
  screenshotUrl?: string | null;
  n8nTicketId?: number | null;
};

type StatusTone = "idle" | "progress" | "action" | "done" | "muted";

function statusMeta(status: string, bridgeOpen: boolean): { label: string; hint: string; tone: StatusTone } {
  if (bridgeOpen || status === "need_info") {
    return {
      label: "Нужен ваш ответ",
      hint: "Поддержка ждёт уточнение в этом чате",
      tone: "action",
    };
  }
  switch (status) {
    case "open":
    case "analyzing":
    case "awaiting_owner":
      return {
        label: "Смотрим",
        hint: "Обращение у поддержки, ответ придёт сюда",
        tone: "progress",
      };
    case "manual":
      return {
        label: "На связи",
        hint: "Можно писать прямо в этом чате",
        tone: "progress",
      };
    case "approved":
    case "fixing":
      return {
        label: "Чиним",
        hint: "Исправление в работе",
        tone: "progress",
      };
    case "rejected":
    case "closed":
      return {
        label: "Закрыто",
        hint: "Это обращение завершено",
        tone: "done",
      };
    default:
      return {
        label: status || "В работе",
        hint: "Статус обновится автоматически",
        tone: "idle",
      };
  }
}

const TONE_PILL: Record<StatusTone, string> = {
  idle: "bg-white/10 text-foreground border-white/15",
  progress: "bg-primary/15 text-primary border-primary/35",
  action: "bg-accent/20 text-accent-foreground border-accent/45 animate-pulse",
  done: "bg-white/5 text-muted-foreground border-border/50",
  muted: "bg-muted text-muted-foreground border-border/40",
};

const TONE_BANNER: Record<StatusTone, string> = {
  idle: "border-border/50 bg-white/[0.03]",
  progress: "border-primary/30 bg-primary/10",
  action: "border-accent/40 bg-accent/15",
  done: "border-border/40 bg-white/[0.02]",
  muted: "border-border/40 bg-muted/40",
};

function collectClientContext(opts?: {
  conversationId?: number | null;
  failureCount?: number | null;
}) {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const win = typeof window !== "undefined" ? window : undefined;
  return {
    route: win?.location?.pathname || "/support",
    href: win?.location?.href || "",
    sessionId: getSessionId(),
    conversationId: opts?.conversationId ?? null,
    failureCount: opts?.failureCount ?? null,
    userAgent: nav?.userAgent || "",
    language: nav?.language || "",
    platform: nav?.platform || "",
    timezone: (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
      } catch {
        return "";
      }
    })(),
    viewport:
      win != null
        ? `${win.innerWidth}x${win.innerHeight}${win.devicePixelRatio ? `@${win.devicePixelRatio}` : ""}`
        : "",
  };
}

function isInternalTechNote(message: SupportMessage): boolean {
  return message.role === "system" && message.content.startsWith("Техконтекст:");
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function SupportPage() {
  const [, setLocation] = useLocation();
  const [tickets, setTickets] = useState<TicketListItem[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [showExtras, setShowExtras] = useState(false);

  const [description, setDescription] = useState("");
  const [expectedBehavior, setExpectedBehavior] = useState("");
  const [screenshotUrl, setScreenshotUrl] = useState("");
  const [reply, setReply] = useState("");
  const [conversationIdHint, setConversationIdHint] = useState<number | null>(null);
  const [failureCountHint, setFailureCountHint] = useState<number | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const conv = params.get("conversationId");
      if (conv) {
        const n = Number(conv);
        if (Number.isFinite(n)) setConversationIdHint(n);
      }
      const fails = params.get("failureCount");
      if (fails) {
        const n = Number(fails);
        if (Number.isFinite(n)) setFailureCountHint(n);
      }
      // Urgent CTA from chat → сразу форма
      if (params.get("new") === "1" || fails) setComposing(true);
    } catch {
      /* ignore */
    }
  }, []);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/support/tickets", { headers: getAuthHeaders() });
      if (!res.ok) throw new Error("Не удалось загрузить обращения");
      const data = (await res.json()) as { tickets: TicketListItem[] };
      setTickets(data.tickets || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTicket = useCallback(async (id: number) => {
    setError(null);
    try {
      const res = await fetch(`/api/support/tickets/${id}`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error("Обращение не найдено");
      const data = (await res.json()) as { ticket: TicketDetail; messages: SupportMessage[] };
      setTicket(data.ticket);
      setMessages(data.messages || []);
      setActiveId(id);
      setComposing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (activeId == null) return;
    const t = window.setInterval(() => {
      void loadTicket(activeId);
    }, 8000);
    return () => window.clearInterval(t);
  }, [activeId, loadTicket]);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !isInternalTechNote(m)),
    [messages],
  );

  const activeMeta = ticket
    ? statusMeta(ticket.status, ticket.bridgeOpen)
    : null;

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/support/tickets", {
        method: "POST",
        headers: {
          ...getAuthHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: description.trim(),
          expectedBehavior: expectedBehavior.trim() || undefined,
          screenshotUrl: screenshotUrl.trim() || undefined,
          sessionId: getSessionId(),
          conversationId: conversationIdHint ?? undefined,
          clientContext: collectClientContext({
            conversationId: conversationIdHint,
            failureCount: failureCountHint,
          }),
        }),
      });
      if (!res.ok && res.status !== 202) throw new Error("Не удалось создать обращение");
      const data = (await res.json()) as {
        ticket: TicketDetail;
        intakeDelivered?: boolean;
      };
      setDescription("");
      setExpectedBehavior("");
      setScreenshotUrl("");
      setShowExtras(false);
      setComposing(false);
      if (data.intakeDelivered === false) {
        setError(
          "Обращение сохранено, но до поддержки пока не дошло. Можно дополнить его в переписке.",
        );
      }
      await loadTickets();
      await loadTicket(data.ticket.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setCreating(false);
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeId || !reply.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/support/tickets/${activeId}/messages`, {
        method: "POST",
        headers: {
          ...getAuthHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ content: reply.trim() }),
      });
      if (!res.ok && res.status !== 202) throw new Error("Не удалось отправить сообщение");
      const data = (await res.json()) as { deliveredToOwner?: boolean };
      setReply("");
      if (data.deliveredToOwner === false) {
        setError("Сообщение сохранено, но уведомление не ушло. Попробуйте позже.");
      }
      await loadTicket(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setSending(false);
    }
  }

  function goBack() {
    if (activeId != null) {
      setActiveId(null);
      setTicket(null);
      setMessages([]);
      void loadTickets();
      return;
    }
    if (composing) {
      setComposing(false);
      return;
    }
    setLocation("/");
  }

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-10 border-b border-border/40 bg-background/90 backdrop-blur px-4 py-3 flex items-center gap-3">
        <button
          type="button"
          onClick={goBack}
          className="p-2 rounded-full hover:bg-white/5 touch-manipulation"
          aria-label="Назад"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="font-display font-semibold truncate flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-primary" />
            {activeId != null
              ? `Обращение №${activeId}`
              : composing
                ? "Новое обращение"
                : "Поддержка"}
          </p>
          <p className="text-xs text-muted-foreground truncate">
            {activeId != null
              ? activeMeta?.hint
              : composing
                ? "Коротко опишите, что не так"
                : "Обращения и переписка с поддержкой"}
          </p>
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {error && (
          <p className="mb-3 text-sm text-destructive rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2">
            {error}
          </p>
        )}

        {activeId == null && !composing && (
          <div className="space-y-5 max-w-lg mx-auto">
            <button
              type="button"
              onClick={() => setComposing(true)}
              className="w-full rounded-2xl bg-primary py-3.5 text-sm font-semibold text-primary-foreground touch-manipulation inline-flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(212,175,55,0.18)]"
            >
              <Plus className="w-4 h-4" />
              Новое обращение
            </button>

            <div className="space-y-2">
              <div className="flex items-end justify-between gap-2 px-0.5">
                <p className="text-sm font-medium">Мои обращения</p>
                <p className="text-[11px] text-muted-foreground">
                  {loading ? "…" : tickets.length ? `${tickets.length}` : "пусто"}
                </p>
              </div>

              {loading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                </div>
              ) : tickets.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border/50 px-4 py-8 text-center space-y-2">
                  <p className="text-sm text-muted-foreground">Пока нет обращений</p>
                  <p className="text-xs text-muted-foreground/80">
                    Нажмите «Новое обращение», если что-то сломалось или непонятно.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {tickets.map((t) => {
                    const meta = statusMeta(t.status, t.bridgeOpen);
                    return (
                      <li key={t.id}>
                        <button
                          type="button"
                          onClick={() => void loadTicket(t.id)}
                          className="w-full text-left rounded-2xl border border-border/45 bg-white/[0.03] px-3.5 py-3.5 hover:bg-white/[0.055] hover:border-primary/30 touch-manipulation transition"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <p className="text-sm font-medium line-clamp-2 leading-snug">
                                {t.description}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                №{t.id}
                                {t.updatedAt ? ` · ${formatShortDate(t.updatedAt)}` : ""}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 mt-0.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide ${TONE_PILL[meta.tone]}`}
                            >
                              {meta.label}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {activeId == null && composing && (
          <form onSubmit={createTicket} className="space-y-4 max-w-lg mx-auto">
            <label className="block space-y-2">
              <span className="text-sm font-medium">Что случилось?</span>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={5}
                required
                autoFocus
                className="w-full rounded-2xl border border-border/60 bg-white/[0.03] px-3.5 py-3 text-sm outline-none focus:border-primary/50"
                placeholder="Например: не списываются запросы / не открывается чат / ошибка после оплаты…"
              />
            </label>

            <button
              type="button"
              onClick={() => setShowExtras((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl border border-border/40 px-3 py-2.5 text-xs text-muted-foreground touch-manipulation"
            >
              <span>Дополнительно (необязательно)</span>
              <ChevronDown className={`w-4 h-4 transition ${showExtras ? "rotate-180" : ""}`} />
            </button>

            {showExtras && (
              <div className="space-y-3 rounded-2xl border border-border/40 bg-white/[0.02] p-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-muted-foreground">Как должно быть</span>
                  <textarea
                    value={expectedBehavior}
                    onChange={(e) => setExpectedBehavior(e.target.value)}
                    rows={2}
                    className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/50"
                    placeholder="Опционально"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-muted-foreground">Ссылка на скриншот</span>
                  <input
                    value={screenshotUrl}
                    onChange={(e) => setScreenshotUrl(e.target.value)}
                    className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/50"
                    placeholder="https://…"
                  />
                </label>
              </div>
            )}

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Устройство, страница и сессия приложатся сами — достаточно описать проблему.
            </p>

            <button
              type="submit"
              disabled={creating || !description.trim()}
              className="w-full rounded-2xl bg-primary py-3.5 text-sm font-semibold text-primary-foreground disabled:opacity-50 touch-manipulation inline-flex items-center justify-center gap-2"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Отправить в поддержку
            </button>
          </form>
        )}

        {activeId != null && (
          <div className="max-w-lg mx-auto flex flex-col gap-3 min-h-[65dvh]">
            {activeMeta && (
              <div
                className={`sticky top-0 z-[1] rounded-2xl border px-3.5 py-3 ${TONE_BANNER[activeMeta.tone]}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                      Статус
                    </p>
                    <p className="text-base font-display font-semibold leading-tight mt-0.5">
                      {activeMeta.label}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">{activeMeta.hint}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${TONE_PILL[activeMeta.tone]}`}
                  >
                    №{activeId}
                  </span>
                </div>
              </div>
            )}

            <div className="flex-1 space-y-2.5 pb-2">
              {visibleMessages.length === 0 ? (
                <p className="text-center text-xs text-muted-foreground py-8">
                  Переписка появится здесь
                </p>
              ) : (
                visibleMessages.map((m) => {
                  const isUser = m.role === "user";
                  const isOwner = m.role === "owner";
                  return (
                    <div
                      key={m.id}
                      className={`rounded-2xl px-3.5 py-2.5 text-sm max-w-[92%] whitespace-pre-wrap ${
                        isUser
                          ? "ml-auto bg-primary/20 border border-primary/30"
                          : isOwner
                            ? "mr-auto bg-white/[0.06] border border-border/50"
                            : "mx-auto text-xs text-muted-foreground border border-border/30 bg-transparent"
                      }`}
                    >
                      {(isOwner || m.role === "system") && (
                        <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                          {isOwner ? "Поддержка" : "Система"}
                        </p>
                      )}
                      {m.content}
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={sendReply}
              className="sticky bottom-0 flex gap-2 pt-2 pb-1 bg-gradient-to-t from-background via-background to-transparent"
            >
              <input
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                className="flex-1 rounded-2xl border border-border/60 bg-white/[0.03] px-3.5 py-3 text-sm outline-none focus:border-primary/50"
                placeholder={
                  activeMeta?.tone === "action"
                    ? "Ответьте поддержке…"
                    : "Написать в поддержку…"
                }
              />
              <button
                type="submit"
                disabled={sending || !reply.trim()}
                className="rounded-2xl bg-primary px-3.5 text-primary-foreground disabled:opacity-50 touch-manipulation"
                aria-label="Отправить"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
