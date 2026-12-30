import { CalendarDays, MapPin, Sun } from "lucide-react";

export type SolarHeader = {
  year: number;
  place: string;
  periodFrom: string;
  periodTo: string;
  returnTime: string;
  provisional?: boolean;
  recalculated?: boolean;
  calculation?: { utc: string; untilUtc: string; timezone: string };
};

const months = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

function utcStamp(iso: string) {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function ruDate(isoDay: string) {
  const [year, month, day] = isoDay.split("-").map(Number);
  return `${day} ${months[month - 1]} ${year}`;
}

export function SolarReadingHeader({ header }: { header: SolarHeader }) {
  return (
    <div className="mb-3 space-y-1.5 text-[13.5px] leading-snug text-foreground/90" data-solar-header>
      <p className="text-[15px] font-medium text-primary">
        {header.recalculated ? "Соляр пересчитан" : "Твой соляр"} {header.year}–{header.year + 1}
      </p>
      <p className="flex items-start gap-2">
        <MapPin size={15} className="mt-0.5 shrink-0 text-primary/80" />
        <span>{header.place}</span>
      </p>
      <p className="flex items-start gap-2">
        <CalendarDays size={15} className="mt-0.5 shrink-0 text-primary/80" />
        <span>{ruDate(header.periodFrom)} — {ruDate(header.periodTo)}</span>
      </p>
      <p className="flex items-start gap-2">
        <Sun size={15} className="mt-0.5 shrink-0 text-primary/80" />
        <span>Солнечное возвращение в {header.returnTime}</span>
      </p>
      {header.provisional && (
        <p className="text-xs text-muted-foreground">Предварительный расчёт: дома зависят от места встречи.</p>
      )}
      {header.calculation && (
        <details className="pt-0.5 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">Данные расчёта</summary>
          <p className="mt-1 break-words">UTC {utcStamp(header.calculation.utc)} — {utcStamp(header.calculation.untilUtc)}</p>
          <p>{header.calculation.timezone}</p>
        </details>
      )}
    </div>
  );
}
