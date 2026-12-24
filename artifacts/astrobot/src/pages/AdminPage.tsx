import React, { useEffect, useMemo, useState } from "react";
import { AppLayout } from "@/components/layout/AppLayout";
import ProductEconomics from "@/components/billing/ProductEconomics";
import { getAuthHeaders } from "@/lib/session";
import { useAuth } from "@/context/AuthContext";
import { toast } from "@/hooks/use-toast";

type ActivationFunnel = {
  periodDays: number | null;
  newProfiles: number;
  withConsent: number;
  onboardingDone: number;
  firstQuestion: number;
  savedAnswer: number;
};

type AdminMetrics = {
  registered: number;
  onboardedGuests: number;
  activeGuests: number;
  emptySessions: number;
  testSessions: number;
  onboardingTotal: number;
  onboardingRegistered: number;
  onboardingConversion: number;
  dau: number;
  wau: number;
  dauShare: number;
  wauShare: number;
  todayArrived: number;
  todayOnboarded: number;
  todayRegistered: number;
  todayChatted: number;
  todayPaid: number;
  todayRevenue: number;
  activationFunnel7d: ActivationFunnel;
  activationFunnelAll: ActivationFunnel;
};

const EMPTY_FUNNEL: ActivationFunnel = {
  periodDays: null,
  newProfiles: 0,
  withConsent: 0,
  onboardingDone: 0,
  firstQuestion: 0,
  savedAnswer: 0,
};

function FunnelStep({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex-1 text-center min-w-[4.5rem]">
      <p className="text-base font-semibold">{value.toLocaleString("ru-RU")}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

type ServiceStatus = "ok" | "degraded" | "error";

type ServiceCheck = {
  id: string;
  name: string;
  status: ServiceStatus;
  message: string;
};

type SystemStatus = {
  overall: ServiceStatus;
  checks: ServiceCheck[];
};

const AUDIENCE_LABELS = {
  guest: "Гости",
  registered: "Зарегистрированные",
  tetia: "Тётя",
  team: "Команда и тесты",
  unknown: "Без профиля",
  total: "Всего",
};

type AudienceRow = {
  segment: keyof typeof AUDIENCE_LABELS;
  activeProfiles: number;
  userMessages: number;
  chatDays: number;
  profileDays: number;
  gross: number;
  revenue: number;
  paymentsCount: number;
  refunded: number;
  refundsCount: number;
};

type AdminFinance = {
  tetiaVisits?: Array<{tag: string; starts: number; issued: number; opened: number; buyers: number; revenue: number}>;
  revenue: number;
  refunded: number;
  paymentsCount: number;
  audience?: AudienceRow[];
};

type FinancePeriod = "today" | "7d" | "30d" | "all" | "custom";

const PERIOD_LABELS: Record<FinancePeriod, string> = {
  today: "Сегодня",
  "7d": "7 дней",
  "30d": "30 дней",
  all: "Всё время",
  custom: "Период",
};

function getPeriodDates(period: FinancePeriod, customFrom: string, customTo: string): { from: string; to: string } {
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);

  if (period === "today") {
    return { from: todayStart.toISOString(), to: now.toISOString() };
  }
  if (period === "7d") {
    const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { from: d.toISOString(), to: now.toISOString() };
  }
  if (period === "30d") {
    const d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { from: d.toISOString(), to: now.toISOString() };
  }
  if (period === "custom") {
    const to = customTo ? new Date(customTo + "T23:59:59.999").toISOString() : now.toISOString();
    return { from: customFrom ? new Date(customFrom + "T00:00:00").toISOString() : "", to };
  }
  return { from: "", to: "" }; // all
}

function fmtRub(n: number): string {
  return n.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₽";
}

function AudienceTable({ title, rows, columns }: {
  title: string;
  rows: AudienceRow[];
  columns: { label: string; value: (row: AudienceRow) => string }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs text-right tabular-nums">
        <caption className="text-left font-medium pb-1">{title}</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="text-left py-2">Аудитория</th>
            {columns.map(({ label }) => <th scope="col" key={label} className="pl-3 py-2">{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.segment} className={`border-t border-border ${row.segment === "total" ? "font-semibold" : ""}`}>
              <th scope="row" className="text-left font-[inherit] py-2">{AUDIENCE_LABELS[row.segment]}</th>
              {columns.map(({ label, value }) => <td key={label} className="pl-3 whitespace-nowrap">{value(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const platforms: Record<string, string> = { yt: "YouTube", tt: "TikTok", ig: "Instagram" };
function TetiaVisits({ rows }: { rows: NonNullable<AdminFinance["tetiaVisits"]> }) {
  const [campaign, setCampaign] = useState("slo2027");
  return <section className="rounded-lg border border-border p-3 space-y-3">
    <h3 className="font-semibold">Тётя · Источники и ролики</h3>
    <p className="text-xs text-muted-foreground">Первый запуск бота за выбранный период. Покупки учитываются с момента запуска по сегодня, без возвратов. Повторные запуски не меняют источник.</p>
    {rows.length ? <div className="overflow-x-auto">
      <table className="w-full text-sm text-right whitespace-nowrap">
        <thead><tr>{["Источник", "Запустили", "Выдано", "Открыли", "Покупатели", "Выручка"].map(label =>
          <th className="px-2 py-1 first:text-left" key={label}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const code = row.tag.slice(0, 2);
          const slug = row.tag.slice(3);
          const label = slug === "profile" ? "профиль" : slug === "manual" ? "по ответу" : slug;
          return <tr key={row.tag} className="border-t border-border">
            <th className="text-left px-2 py-2 font-medium">{platforms[code] ? platforms[code] + " · " + label : "Без метки"}</th>
            {[row.starts,row.issued,row.opened,row.buyers,fmtRub(row.revenue)].map((value,i)=><td key={i} className="px-2">{value}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div> : <p className="text-sm">За этот период запусков пока нет.</p>}
    <details className="text-sm">
      <summary className="cursor-pointer">Ссылки на бота для ролика</summary>
      <label className="block my-2">Код ролика
        <input className="ml-2 border rounded bg-background px-2 py-1" value={campaign} maxLength={61}
          onChange={e=>setCampaign(e.target.value.toLowerCase().trim())}/>
      </label>
      {/^[a-z0-9_-]+$/.test(campaign) && !["profile","manual"].includes(campaign)
        ? Object.entries(platforms).map(([code, name])=><label key={code} className="block my-2">{name}
          <input readOnly className="block w-full bg-background rounded border p-2" onFocus={e=>e.target.select()}
            value={`https://t.me/tetia_astro_bot?start=${code}_${campaign}`}/></label>)
        : <p>Используй латиницу, цифры, дефис или подчёркивание. Коды profile и manual заняты.</p>}
    </details>
  </section>;
}

function AudienceReport({ finance }: { finance: AdminFinance }) {
  const { audience } = finance;
  const total = audience?.find(row => row.segment === "total");
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="rounded-lg bg-background border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">До возвратов</p>
          <p className="text-lg font-semibold">{fmtRub(total?.gross ?? finance.revenue + finance.refunded)}</p>
          <p className="text-xs text-muted-foreground">Платежей: {total?.paymentsCount ?? finance.paymentsCount}</p>
        </div>
        <div className="rounded-lg bg-background border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">Возвраты</p>
          <p className="text-lg font-semibold text-destructive">{fmtRub(total?.refunded ?? finance.refunded)}</p>
          {total && <p className="text-xs text-muted-foreground">Возвратов: {total.refundsCount}</p>}
        </div>
        <div className="rounded-lg bg-background border border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">После возвратов</p>
          <p className="text-lg font-semibold text-green-400">{fmtRub(finance.revenue)}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Прежний итог (только succeeded): платежей — {finance.paymentsCount}, возвратов на {fmtRub(finance.refunded)}, после возвратов — {fmtRub(finance.revenue)}.
      </p>
      {finance.tetiaVisits ? <TetiaVisits rows={finance.tetiaVisits} /> :
        <p className="text-sm text-muted-foreground">Статистика источников Тёти временно недоступна.</p>}
      {audience && total ? (
        <>
          <AudienceTable title="Платежи и возвраты" rows={audience} columns={[
            { label: "Платежей", value: r => r.paymentsCount.toLocaleString("ru-RU") },
            { label: "До возвратов", value: r => fmtRub(r.gross) },
            { label: "Возвратов", value: r => r.refundsCount.toLocaleString("ru-RU") },
            { label: "Возвращено", value: r => fmtRub(r.refunded) },
            { label: "Осталось", value: r => fmtRub(r.revenue) },
          ]} />
          <p className="text-xs text-muted-foreground">
            Период — по дате создания платежа. Учтены succeeded и refunded. Платёж со статусом refunded или датой возврата считается возвращённым полностью, даже если возврат был позже. Остаток — выручка, не прибыль.
          </p>
          <AudienceTable title="Активность в чате" rows={audience} columns={[
            { label: "Сообщений", value: r => r.userMessages.toLocaleString("ru-RU") },
            { label: "Активных профилей", value: r => r.activeProfiles.toLocaleString("ru-RU") },
            { label: "Дней чата", value: r => r.chatDays.toLocaleString("ru-RU") },
            { label: "Профиле-дней", value: r => r.profileDays.toLocaleString("ru-RU") },
          ]} />
          <div className="text-xs text-muted-foreground space-y-1">
            <p>Только сохранённые сообщения пользователя, без ответов бота. Активный профиль написал хотя бы раз. Без профиля считаются сообщения и дни, но не люди.</p>
            <p>Дни чата — уникальные даты UTC. В итоге общая дата учитывается один раз, в профиле-днях — по разу для каждого активного профиля. Границы выбранных дат — по местному времени.</p>
            <p>Группа определяется по профилю сейчас, а не на дату операции. Сначала администраторы и тесты, затем источник «Тётя», остальные — с почтой или без. После регистрации прошлые сообщения гостя могут перейти в другую группу.</p>
          </div>
        </>
      ) : <p className="text-xs text-muted-foreground">Разбивка недоступна. Показаны только платежи succeeded.</p>}
    </div>
  );
}

type AdminUser = {
  id: number;
  email: string | null;
  sessionId: string;
  requestsUsed: number;
  requestsBalance: number;
  freeRemaining: number;
  isUnlimited: boolean;
  remaining: number;
  updatedAt: string;
};

type AdminPayment = {
  id: number;
  createdAt: string;
  packageCode: string;
  creditsGranted: number;
  status: string;
  creditsAppliedAt: string | null;
  refundedAt: string | null;
  providerPaymentId: string;
};

export default function AdminPage() {
  const { email, isLoggedIn } = useAuth();
  const [queryEmail, setQueryEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [payments, setPayments] = useState<AdminPayment[]>([]);
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [finance, setFinance] = useState<AdminFinance | null>(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const financeRequest = React.useRef<AbortController | null>(null);
  const [financePeriod, setFinancePeriod] = useState<FinancePeriod>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [promptLoading, setPromptLoading] = useState(false);
  const [promptVisible, setPromptVisible] = useState(false);
  const [promptCopied, setPromptCopied] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  const noteAccess = (res: Response, payload: { error?: string }) => {
    if (res.status === 403) {
      setAccessError(payload.error || "Доступ только для администратора");
    }
  };

  const canSearch = useMemo(() => queryEmail.trim().length > 4, [queryEmail]);

  const fetchMetrics = async () => {
    setMetricsLoading(true);
    try {
      const res = await fetch("/api/admin/metrics", { headers: getAuthHeaders() });
      const payload = (await res.json()) as { ok?: boolean; error?: string } & Partial<AdminMetrics>;
      if (!res.ok || !payload.ok) {
        noteAccess(res, payload);
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      setAccessError(null);
      setMetrics({
        registered: payload.registered ?? 0,
        onboardedGuests: payload.onboardedGuests ?? 0,
        activeGuests: payload.activeGuests ?? 0,
        emptySessions: payload.emptySessions ?? 0,
        testSessions: payload.testSessions ?? 0,
        onboardingTotal: payload.onboardingTotal ?? 0,
        onboardingRegistered: payload.onboardingRegistered ?? 0,
        onboardingConversion: payload.onboardingConversion ?? 0,
        dau: payload.dau ?? 0,
        wau: payload.wau ?? 0,
        dauShare: payload.dauShare ?? 0,
        wauShare: payload.wauShare ?? 0,
        todayArrived: payload.todayArrived ?? 0,
        todayOnboarded: payload.todayOnboarded ?? 0,
        todayRegistered: payload.todayRegistered ?? 0,
        todayChatted: payload.todayChatted ?? 0,
        todayPaid: payload.todayPaid ?? 0,
        todayRevenue: payload.todayRevenue ?? 0,
        activationFunnel7d: payload.activationFunnel7d ?? { ...EMPTY_FUNNEL, periodDays: 7 },
        activationFunnelAll: payload.activationFunnelAll ?? EMPTY_FUNNEL,
      });
    } catch {
      // metrics are best-effort, skip toast noise
    } finally {
      setMetricsLoading(false);
    }
  };

  const fetchStatus = async () => {
    setStatusLoading(true);
    try {
      const res = await fetch("/api/admin/status", { headers: getAuthHeaders() });
      const payload = (await res.json()) as { ok?: boolean; error?: string; overall?: ServiceStatus; checks?: ServiceCheck[] };
      if (!res.ok || !payload.ok) {
        noteAccess(res, payload);
        throw new Error();
      }
      setAccessError(null);
      setSystemStatus({ overall: payload.overall ?? "error", checks: payload.checks ?? [] });
    } catch {
      // best-effort
    } finally {
      setStatusLoading(false);
    }
  };

  const clearFinance = () => {
    financeRequest.current?.abort();
    setFinance(null);
    setFinanceLoading(false);
  };

  const fetchFinance = async (period: FinancePeriod, cfrom: string, cto: string) => {
    clearFinance();
    const controller = new AbortController();
    financeRequest.current = controller;
    setFinanceLoading(true);
    try {
      const { from, to } = getPeriodDates(period, cfrom, cto);
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const res = await fetch(`/api/admin/finance?${params.toString()}`, { headers: getAuthHeaders(), signal: controller.signal });
      const payload = (await res.json()) as { ok?: boolean; error?: string } & Partial<AdminFinance>;
      if (controller.signal.aborted) return;
      if (!res.ok || !payload.ok) {
        noteAccess(res, payload);
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      setAccessError(null);
      setFinance({
        revenue: payload.revenue ?? 0,
        refunded: payload.refunded ?? 0,
        paymentsCount: payload.paymentsCount ?? 0,
        audience: payload.audience,
        tetiaVisits: payload.tetiaVisits,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        toast({ title: "Не удалось загрузить отчёт", description: err instanceof Error ? err.message : "Ошибка загрузки" });
      }
    } finally {
      if (!controller.signal.aborted) setFinanceLoading(false);
    }
  };

  const fetchPrompt = async () => {
    setPromptLoading(true);
    try {
      const res = await fetch("/api/admin/prompt", { headers: getAuthHeaders() });
      const payload = (await res.json()) as { ok?: boolean; prompt?: string; error?: string };
      if (!res.ok || !payload.ok) throw new Error(payload.error || `Ошибка (${res.status})`);
      setPrompt(payload.prompt ?? "");
      setPromptVisible(true);
    } catch (err) {
      toast({ title: "Ошибка", description: err instanceof Error ? err.message : "Не удалось загрузить промпт" });
    } finally {
      setPromptLoading(false);
    }
  };

  useEffect(() => {
    if (isLoggedIn) {
      fetchStatus();
      fetchMetrics();
      fetchFinance(financePeriod, customFrom, customTo);
    }
    return () => financeRequest.current?.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isLoggedIn) return;
    const tick = window.setInterval(() => {
      void fetchMetrics();
    }, 20_000);
    return () => window.clearInterval(tick);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  const handlePeriodChange = (p: FinancePeriod) => {
    setFinancePeriod(p);
    if (p === "custom") clearFinance();
    else fetchFinance(p, customFrom, customTo);
  };

  const fetchUser = async () => {
    if (!canSearch) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/users?email=${encodeURIComponent(queryEmail.trim())}`, {
        headers: getAuthHeaders(),
      });
      const payload = (await res.json()) as {
        error?: string;
        user?: AdminUser;
        payments?: AdminPayment[];
      };
      if (!res.ok || !payload.user) {
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      setUser(payload.user);
      setPayments(payload.payments ?? []);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось загрузить пользователя";
      toast({ title: "Ошибка", description: message });
      setUser(null);
      setPayments([]);
    } finally {
      setLoading(false);
    }
  };

  const grant = async (credits: number) => {
    if (!user?.email) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users/grant-credits", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ email: user.email, credits }),
      });
      const payload = (await res.json()) as { error?: string; granted?: number };
      if (!res.ok) {
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      toast({
        title: "Готово",
        description: `Начислено ${payload.granted ?? credits} запросов`,
      });
      await fetchUser();
    } catch (err) {
      toast({
        title: "Ошибка начисления",
        description: err instanceof Error ? err.message : "Не удалось начислить запросы",
      });
    } finally {
      setLoading(false);
    }
  };

  const refund = async (providerPaymentId: string) => {
    if (!confirm('Вернуть деньги за этот платёж? Действие нельзя отменить.')) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/payments/refund", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ providerPaymentId }),
      });
      const payload = (await res.json()) as { error?: string; refundId?: string };
      if (!res.ok) {
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      toast({
        title: "Возврат выполнен",
        description: `Деньги возвращены, запросы списаны. ID возврата: ${payload.refundId}`,
      });
      await fetchUser();
    } catch (err) {
      toast({
        title: "Ошибка возврата",
        description: err instanceof Error ? err.message : "Не удалось выполнить возврат",
      });
    } finally {
      setLoading(false);
    }
  };

  const reconcile = async () => {
    if (!user?.email) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/users/reconcile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ email: user.email }),
      });
      const payload = (await res.json()) as { error?: string; applied?: number };
      if (!res.ok) {
        throw new Error(payload.error || `Ошибка (${res.status})`);
      }
      toast({
        title: "Reconcile выполнен",
        description: payload.applied
          ? `Доначислено: +${payload.applied}`
          : "Начислять было нечего",
      });
      await fetchUser();
    } catch (err) {
      toast({
        title: "Ошибка reconcile",
        description: err instanceof Error ? err.message : "Не удалось выполнить reconcile",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppLayout>
      <div className="flex-1 overflow-y-auto px-4 py-4 max-w-3xl mx-auto w-full space-y-4">
        <div className="mb-4 flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">Админка</h1>
          <button
            type="button"
            onClick={() => { window.location.assign("/chat"); }}
            className="text-sm text-primary underline underline-offset-2"
          >
            Вернуться в чат
          </button>
        </div>

        {!isLoggedIn ? (
          <div className="rounded-xl border border-border bg-card p-4 text-sm">
            Нужно войти в аккаунт администратора.
          </div>
        ) : null}

        {accessError ? (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
            {accessError}
            {email ? ` Сейчас вход: ${email}.` : ""}
          </div>
        ) : null}

        {/* System status */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Состояние системы</p>
            <button
              type="button"
              onClick={fetchStatus}
              disabled={statusLoading}
              className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {statusLoading ? "Проверяю..." : "Обновить"}
            </button>
          </div>

          {statusLoading && !systemStatus ? (
            <p className="text-sm text-muted-foreground">Проверяю...</p>
          ) : systemStatus ? (
            <div className="space-y-3">
              {/* Overall banner */}
              <div className={`flex items-center gap-2 rounded-lg px-3 py-2.5 ${
                systemStatus.overall === "ok"
                  ? "bg-green-500/10 border border-green-500/25"
                  : systemStatus.overall === "degraded"
                  ? "bg-amber-500/10 border border-amber-500/25"
                  : "bg-destructive/10 border border-destructive/25"
              }`}>
                <span className="text-lg leading-none">
                  {systemStatus.overall === "ok" ? "✅" : systemStatus.overall === "degraded" ? "⚠️" : "🔴"}
                </span>
                <span className={`text-sm font-medium ${
                  systemStatus.overall === "ok"
                    ? "text-green-400"
                    : systemStatus.overall === "degraded"
                    ? "text-amber-400"
                    : "text-destructive"
                }`}>
                  {systemStatus.overall === "ok"
                    ? "Всё работает нормально"
                    : systemStatus.overall === "degraded"
                    ? "Работает, но кое-что не настроено"
                    : "Есть серьёзные проблемы"}
                </span>
              </div>

              {/* Per-service list */}
              <div className="space-y-1.5">
                {systemStatus.checks.map((svc) => (
                  <div key={svc.id} className="flex items-start gap-2.5 rounded-lg px-3 py-2 bg-background border border-border">
                    <span className="mt-0.5 text-sm leading-none">
                      {svc.status === "ok" ? "🟢" : svc.status === "degraded" ? "🟡" : "🔴"}
                    </span>
                    <div>
                      <p className="text-sm font-medium leading-tight">{svc.name}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{svc.message}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Доходы и активность</p>
            <div className="flex gap-1 flex-wrap">
              {(["today", "7d", "30d", "all", "custom"] as FinancePeriod[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handlePeriodChange(p)}
                  className={`px-2 py-1 rounded-md text-xs border ${financePeriod === p ? "bg-primary text-primary-foreground border-primary" : "border-border bg-transparent text-muted-foreground hover:bg-white/5"}`}
                >
                  {PERIOD_LABELS[p]}
                </button>
              ))}
            </div>
          </div>

          {financePeriod === "custom" && (
            <div className="flex flex-wrap gap-2 items-end">
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted-foreground">С</label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => { clearFinance(); setCustomFrom(e.target.value); }}
                  className="bg-background border border-border rounded-lg px-2 py-1 text-sm outline-none focus:border-primary/50"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-muted-foreground">По</label>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => { clearFinance(); setCustomTo(e.target.value); }}
                  className="bg-background border border-border rounded-lg px-2 py-1 text-sm outline-none focus:border-primary/50"
                />
              </div>
              <button
                type="button"
                onClick={() => fetchFinance("custom", customFrom, customTo)}
                disabled={financeLoading}
                className="px-3 py-1 rounded-lg text-sm bg-primary text-primary-foreground disabled:opacity-50"
              >
                Применить
              </button>
            </div>
          )}

          {financeLoading ? (
            <p className="text-sm text-muted-foreground">Загрузка...</p>
          ) : finance && isLoggedIn ? <AudienceReport finance={finance} /> : null}
        </div>

        {isLoggedIn && finance && <ProductEconomics />}

        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Пользователи</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.open("/?test=true", "_blank")}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                title="Открыть сайт в тестовом режиме"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2v-4M9 21H5a2 2 0 0 1-2-2v-4m0 0h18"/>
                </svg>
                Тест
              </button>
              <button
              type="button"
              title="Скачать список e-mail (CSV)"
              onClick={async () => {
                try {
                  const res = await fetch("/api/admin/export/emails", { headers: getAuthHeaders(), cache: "no-store" });
                  if (!res.ok) throw new Error(`Ошибка (${res.status})`);
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch (err) {
                  toast({ title: "Ошибка", description: err instanceof Error ? err.message : "Не удалось скачать" });
                }
              }}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              CSV
              </button>
            </div>
          </div>
          {metricsLoading ? (
            <p className="text-sm text-muted-foreground">Загрузка...</p>
          ) : metrics ? (
            <div className="space-y-3">
              <div className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-primary">Сегодня, по Москве</p>
                  <p className="text-[11px] text-muted-foreground">само обновляется</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-lg font-semibold">{metrics.todayArrived.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">согласились и зашли</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold">{metrics.todayOnboarded.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">прошли знакомство</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold">{metrics.todayChatted.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">написали в чат</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold">{metrics.todayRegistered.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">вошли в аккаунт</p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Оплатили: {metrics.todayPaid.toLocaleString("ru-RU")} · {fmtRub(metrics.todayRevenue)}
                </p>
              </div>

              {/* Segments */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">Зарегистрированные пользователи</p>
                  <p className="text-lg font-semibold">{metrics.registered.toLocaleString("ru-RU")}</p>
                </div>
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">Не прошли регистрацию</p>
                  <p className="text-lg font-semibold">{metrics.onboardedGuests.toLocaleString("ru-RU")}</p>
                </div>
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">Активных гостей</p>
                  <p className="text-lg font-semibold">{metrics.activeGuests.toLocaleString("ru-RU")}</p>
                  <p className="text-xs text-muted-foreground">без анкеты, счётчик запросов больше нуля</p>
                </div>
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">Пустых сессий</p>
                  <p className="text-lg font-semibold text-muted-foreground">{metrics.emptySessions.toLocaleString("ru-RU")}</p>
                  <p className="text-xs text-muted-foreground">без анкеты, счётчик запросов равен нулю</p>
                </div>
              </div>

              <div className="rounded-lg bg-background border border-border px-3 py-2.5 space-y-3">
                <div>
                  <p className="text-xs font-medium">Приближённая воронка до сохранённого ответа</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Считается по уже хранимым профилям и сообщениям. Это не события экрана и не доказательство, что ответ увидели.
                  </p>
                </div>
                {[metrics.activationFunnel7d, metrics.activationFunnelAll].map((funnel) => (
                  <div key={funnel.periodDays ?? "all"} className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {funnel.periodDays ? `Новые профили за ${funnel.periodDays} дней` : "Новые профили за всё время"}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <FunnelStep label="профили" value={funnel.newProfiles} />
                      <span className="text-muted-foreground">→</span>
                      <FunnelStep label="согласие" value={funnel.withConsent} />
                      <span className="text-muted-foreground">→</span>
                      <FunnelStep label="анкета" value={funnel.onboardingDone} />
                      <span className="text-muted-foreground">→</span>
                      <FunnelStep label="вопрос" value={funnel.firstQuestion} />
                      <span className="text-muted-foreground">→</span>
                      <FunnelStep label="ответ в базе" value={funnel.savedAnswer} />
                    </div>
                  </div>
                ))}
                <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
                  <li>GET /me создаёт профиль ещё до просмотра экрана, поэтому первый шаг — не «первое открытие».</li>
                  <li>Сохранённый ответ ассистента не равен увиденному ответу во вкладке.</li>
                  <li>Источник рекламы сейчас не хранится, поэтому когорту по каналу посчитать нельзя.</li>
                  <li>Тестовые сессии, админы и профили Тёти исключены. Имя, дата рождения, город и текст вопроса в расчёт не входят.</li>
                </ul>
              </div>

              {/* Onboarding → Registration conversion */}
              <div className="rounded-lg bg-background border border-border px-3 py-2.5 space-y-2">
                <p className="text-xs font-medium">Воронка: онбординг → регистрация</p>
                <div className="flex items-center gap-3">
                  <div className="flex-1 text-center">
                    <p className="text-base font-semibold">{metrics.onboardingTotal.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">прошли онбординг</p>
                  </div>
                  <span className="text-muted-foreground">→</span>
                  <div className="flex-1 text-center">
                    <p className="text-base font-semibold">{metrics.onboardingRegistered.toLocaleString("ru-RU")}</p>
                    <p className="text-xs text-muted-foreground">зарегистрировались</p>
                  </div>
                  <span className="text-muted-foreground">=</span>
                  <div className="flex-1 text-center">
                    <p className={`text-base font-semibold ${metrics.onboardingConversion >= 0.5 ? "text-green-400" : metrics.onboardingConversion >= 0.2 ? "text-amber-400" : "text-destructive"}`}>
                      {(metrics.onboardingConversion * 100).toFixed(1)}%
                    </p>
                    <p className="text-xs text-muted-foreground">конверсия</p>
                  </div>
                </div>
              </div>

              {/* DAU / WAU */}
              <p className="text-xs text-muted-foreground">
                DAU и WAU ниже — прежние показатели зарегистрированных по сообщениям любой роли, включая ответы бота. Они не равны активности по сообщениям пользователей выше.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">DAU (сегодня)</p>
                  <p className="text-lg font-semibold">{metrics.dau.toLocaleString("ru-RU")}</p>
                  <p className="text-xs text-muted-foreground">
                    {(metrics.dauShare * 100).toFixed(1)}% от зарегистрированных
                  </p>
                </div>
                <div className="rounded-lg bg-background border border-border px-3 py-2">
                  <p className="text-xs text-muted-foreground">WAU (7 дней)</p>
                  <p className="text-lg font-semibold">{metrics.wau.toLocaleString("ru-RU")}</p>
                  <p className="text-xs text-muted-foreground">
                    {(metrics.wauShare * 100).toFixed(1)}% от зарегистрированных
                  </p>
                </div>
              </div>

              {metrics.testSessions > 0 && (
                <div className="rounded-lg bg-amber-500/5 border border-amber-500/20 px-3 py-2">
                  <p className="text-xs text-amber-400">
                    {metrics.testSessions.toLocaleString("ru-RU")} тестовых сессий помечено флагом <code className="bg-white/10 px-1 rounded">is_test</code> — в отчёте по аудиториям они учтены в группе «Команда и тесты».
                  </p>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* System prompt viewer */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Системный промпт</p>
            <div className="flex items-center gap-3">
              {promptVisible && prompt !== null && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(prompt).then(() => {
                      setPromptCopied(true);
                      setTimeout(() => setPromptCopied(false), 2000);
                    });
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  {promptCopied ? "Скопировано ✓" : "Копировать"}
                </button>
              )}
              <button
                type="button"
                onClick={promptVisible ? () => setPromptVisible(false) : fetchPrompt}
                disabled={promptLoading}
                className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                {promptLoading ? "Загружаю..." : promptVisible ? "Скрыть" : "Показать"}
              </button>
            </div>
          </div>
          {promptVisible && prompt !== null && (
            <textarea
              readOnly
              value={prompt}
              rows={20}
              className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs font-mono resize-y outline-none text-foreground"
            />
          )}
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <p className="text-xs text-muted-foreground">
            Вошли как: {email ?? "неизвестно"}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={queryEmail}
              onChange={(e) => setQueryEmail(e.target.value)}
              placeholder="email пользователя"
              className="flex-1 bg-background border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50"
            />
            <button
              type="button"
              onClick={fetchUser}
              disabled={!canSearch || loading}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50"
            >
              Найти
            </button>
          </div>
        </div>

        {user ? (
          <div className="mt-4 space-y-3">
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm"><span className="text-muted-foreground">Email:</span> {user.email}</p>
              <p className="text-sm"><span className="text-muted-foreground">Session:</span> {user.sessionId}</p>
              <p className="text-sm"><span className="text-muted-foreground">Бесплатно осталось:</span> {user.freeRemaining}</p>
              <p className="text-sm"><span className="text-muted-foreground">Платный баланс:</span> {user.requestsBalance}</p>
              <p className="text-sm"><span className="text-muted-foreground">Всего доступно:</span> {user.isUnlimited ? "unlimited" : user.remaining}</p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-medium mb-2">Операции</p>
              <div className="flex flex-wrap gap-2">
                {[10, 30, 50, 100].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => grant(n)}
                    disabled={loading}
                    className="px-3 py-2 rounded-lg text-sm bg-white/5 border border-border hover:bg-white/10 disabled:opacity-50"
                  >
                    +{n}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={reconcile}
                  disabled={loading}
                  className="px-3 py-2 rounded-lg text-sm bg-primary/10 border border-primary/30 text-primary disabled:opacity-50"
                >
                  Reconcile платежи
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-medium mb-2">Последние платежи</p>
              {payments.length === 0 ? (
                <p className="text-sm text-muted-foreground">Платежей не найдено.</p>
              ) : (
                <div className="space-y-2">
                  {payments.map((p) => (
                    <div key={p.id} className="rounded-lg border border-border px-3 py-2 text-xs">
                      <div className="flex flex-wrap gap-3 items-center">
                        <span>{new Date(p.createdAt).toLocaleString("ru-RU")}</span>
                        <span>{p.packageCode}</span>
                        <span>+{p.creditsGranted}</span>
                        <span className={p.status === "refunded" ? "text-destructive" : p.status === "succeeded" ? "text-green-400" : ""}>
                          status: {p.status}
                        </span>
                        <span>applied: {p.creditsAppliedAt ? "yes" : "no"}</span>
                        {p.status === "succeeded" && !p.refundedAt && (
                          <button
                            type="button"
                            onClick={() => refund(p.providerPaymentId)}
                            disabled={loading}
                            className="ml-auto px-2 py-1 rounded-md text-xs bg-destructive/10 border border-destructive/30 text-destructive hover:bg-destructive/20 disabled:opacity-50"
                          >
                            Вернуть
                          </button>
                        )}
                        {p.refundedAt && (
                          <span className="ml-auto text-destructive">↩ возвращён</span>
                        )}
                      </div>
                      <div className="text-muted-foreground mt-1 break-all">
                        {p.providerPaymentId}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </AppLayout>
  );
}

