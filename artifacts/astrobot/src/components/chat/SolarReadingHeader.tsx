import { Sun } from "lucide-react";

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

function ruDate(isoDay: string) {
  const [year, month, day] = isoDay.split("-").map(Number);
  return `${day} ${months[month - 1]} ${year}`;
}

function cityName(place: string) {
  return place.split(",")[0]?.trim() || place;
}

export function SolarReadingHeader({ header }: { header: SolarHeader }) {
  return (
    <div
      className="mx-3 mb-1 flex items-center gap-2.5 rounded-2xl border border-primary/35 bg-primary/[0.06] px-3 py-2"
      data-solar-header
    >
      <Sun size={18} className="shrink-0 text-primary" />
      <div className="min-w-0">
        <p className="text-[15px] font-medium leading-tight text-primary">
          {header.recalculated ? "Соляр пересчитан" : "Соляр"} {header.year}–{header.year + 1}
        </p>
        <p className="truncate text-[13px] leading-tight text-foreground/70">
          {ruDate(header.periodFrom)} · {cityName(header.place)}
        </p>
      </div>
    </div>
  );
}
