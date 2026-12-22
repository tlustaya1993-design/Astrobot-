import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAuthHeaders } from '@/lib/session';
import { economics, expense, fullUse } from '@/lib/product-economics';
import { PACKAGES } from '@/content/legal';

type MeterRow = {
  day: string; feature: string; provider: string; model: string;
  attempts: number; retries: number; failures: number; cacheHits: number;
  missingUsage: number; missingCost: number;
  inputTokens: number | null; outputTokens: number | null;
  cacheReadTokens: number | null; cacheWriteTokens: number | null; costUsd: number | null;
};

function Usage({ rows }: { rows: MeterRow[] }) {
  if (!rows.length) return <p>Нет данных счётчика за период. Это не означает нулевые расходы.</p>;
  const totals = rows.reduce((t, r) => ({
    calls: t.calls + r.attempts, missing: t.missing + r.missingCost,
    tokensMissing: t.tokensMissing + r.missingUsage, usd: t.usd + (r.costUsd ?? 0),
  }), { calls: 0, missing: 0, tokensMissing: 0, usd: 0 });
  return (
    <details className="rounded-lg border border-border p-2">
      <summary className="cursor-pointer">Вызовов: {totals.calls} · без стоимости: {totals.missing} · без токенов: {totals.tokensMissing}</summary>
      <p className="mt-2">Только известные суммы: {totals.calls > totals.missing ? `$${totals.usd.toFixed(5)}` : 'нет данных'}. Включая команду и тесты. Пропуски не восстановлены.</p>
      <div className="max-h-64 overflow-auto">
        {rows.map(r => (
          <div key={[r.day, r.feature, r.provider, r.model].join(':')} className="border-b border-border py-2 break-words">
            <p>{r.day} · {r.feature} · {r.provider} / {r.model}</p>
            {r.cacheHits ? <p>Из кэша: {r.cacheHits}</p> : <>
              <p>Попытки: {r.attempts}, повторы: {r.retries}, ошибки: {r.failures}</p>
              <p>Вход / выход: {r.inputTokens ?? '—'} / {r.outputTokens ?? '—'} · кэш чтение / запись: {r.cacheReadTokens ?? '—'} / {r.cacheWriteTokens ?? '—'}</p>
              <p>Учтено: {r.costUsd == null ? '—' : `$${r.costUsd.toFixed(6)}`} · без цены: {r.missingCost} · без токенов: {r.missingUsage}</p>
            </>}
          </div>
        ))}
      </div>
    </details>
  );
}

type Report = {
  sales: Array<{ code: string; sales: number; credits: number; net: number }>;
  chatDays: number;
  usage: MeterRow[];
};

const dayAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const rub = (amount: number) => `${amount.toLocaleString('ru-RU', { maximumFractionDigits: 4 })} ₽`;
const fields = {
  fees: 'Фактические комиссии, ₽',
  models: 'Все модели по счетам, ₽',
  infra: 'Прямая инфраструктура, ₽',
  unit: 'Сценарий: себестоимость платной единицы, ₽',
};

function Calculation({ report }: { report: Report }) {
  const [values, setValues] = useState({ fees: '', models: '', infra: '', unit: '' });
  const [verified, setVerified] = useState(false);
  const net = report.sales.reduce((sum, item) => sum + item.net, 0);
  const credits = report.sales.reduce((sum, item) => sum + item.credits, 0);
  const fees = expense(values.fees);
  const unit = expense(values.unit);
  const result = economics(net, report.chatDays, fees, expense(values.models), expense(values.infra));
  const mix = fullUse(net, credits, fees, unit);
  return (
    <div className="space-y-3">
      <p>После возвратов: <strong>{rub(net)}</strong> · {credits} ед. · {report.chatDays} активных пользовательских дней в чате</p>
      <p className="text-muted-foreground">По дате создания успешного платежа. Гости, аккаунты и «Тётя», без команды, тестов и платежей без профиля. День — один профиль с вопросом за сутки. Чтение ленты не отслеживается.</p>
      {report.sales.map(s => <p key={s.code}>{s.code}: {s.sales} покупок · {rub(s.net)}</p>)}
      <Usage rows={report.usage} />
      <p>Сверьте расход с провайдером за тот же период. Включите бесплатные вызовы, фоновые задачи, повторы и расходы команды. Суммы вводятся только для расчёта в браузере.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {(Object.keys(fields) as Array<keyof typeof fields>).map(key => (
          <label className="flex flex-col justify-between gap-1" key={key}>{fields[key]}
            <input inputMode="decimal" className="w-full rounded-lg bg-muted p-2" value={values[key]}
              placeholder="Нет данных" onChange={e => {
                setValues({ ...values, [key]: e.target.value });
                if (key !== 'unit') setVerified(false);
              }} />
          </label>
        ))}
      </div>
      <label className="flex gap-2">
        <input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} disabled={!result} />
        Суммы сверены со счетами, включая периоды без данных счётчика
      </label>
      {result ? (
        <div className="rounded-lg bg-primary/10 p-3 space-y-1">
          <p>По введённым расходам: {result.margin.toFixed(3)}% · {!verified ? 'сверка не подтверждена' : result.passes ? 'выше 70%' : 'не выше 70%'}</p>
          <p>Запас на дополнительное бесплатное общение за активный день: {result.extraPerDay == null ? 'нет активных дней' : rub(result.extraPerDay)}</p>
        </div>
      ) : <p>{net <= 0 ? 'Нет выручки для расчёта маржи.' : 'Не хватает подтверждённых расходов. Пустое поле не равно нулю.'}</p>}
      <details>
        <summary className="cursor-pointer text-primary">Если все пакеты использовать полностью</summary>
        <div className="space-y-1 pt-2">
          <p>Отдельный сценарий до бесплатных вызовов и инфраструктуры. Для текущего прайса комиссия условно 4,27%, для фактических продаж — из поля выше. Затраты на единицу должны быть строго ниже границы.</p>
          {PACKAGES.map(pkg => {
            const revenue = Number(pkg.price.replace(/\D/g, ''));
            const item = fullUse(revenue, pkg.requests, revenue * 0.0427, unit)!;
            return <p key={pkg.title}>{pkg.title}: граница {rub(item.exclusiveLimit)}{item.margin != null && ` · ${item.margin.toFixed(2)}%`}</p>;
          })}
          {mix && <p>По фактическим продажам: граница {rub(mix.exclusiveLimit)}{mix.margin != null && ` · ${mix.margin.toFixed(2)}%`}</p>}
        </div>
      </details>
    </div>
  );
}

export default function ProductEconomics() {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => dayAgo(30));
  const [through, setThrough] = useState(() => dayAgo(1));
  const valid = Boolean(from && through && from <= through && through <= dayAgo(0));
  const report = useQuery<Report>({
    queryKey: ['admin-economics', from, through],
    enabled: open && valid,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/admin/economics?${new URLSearchParams({ from, through })}`,
        { headers: getAuthHeaders(), cache: 'no-store', signal });
      if (!response.ok) throw new Error('Нет отчёта');
      return response.json();
    },
  });
  return (
    <details onToggle={e => setOpen(e.currentTarget.open)} className="rounded-xl border border-border p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer text-sm font-medium">Экономика продукта · цель выше 70%</summary>
      <div className="my-3 flex flex-wrap gap-3">
        <label>С (UTC) <input className="rounded bg-muted p-1" type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>По (UTC) <input className="rounded bg-muted p-1" type="date" value={through} max={dayAgo(0)} onChange={e => setThrough(e.target.value)} /></label>
      </div>
      {!valid ? 'Проверьте границы периода.' : report.isError ? 'Не удалось получить отчёт.' :
        report.data ? <Calculation key={`${from}:${through}:${report.dataUpdatedAt}`} report={report.data} /> : 'Загрузка…'}
    </details>
  );
}
