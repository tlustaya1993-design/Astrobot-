import { useState } from "react";
import { MapPin, Check, ArrowRight } from "lucide-react";
import { CityAutocomplete } from "@/components/ui/CityAutocomplete";

export type SolarPlace = { label: string; lat: number; lng: number; provisional?: boolean; hint?: string };
export type SolarPeriodChoice = { year: number; label: string };
export type CityPrompt = {
  original: string; deliveryId: string; step?: "period" | "city"; periods?: SolarPeriodChoice[];
  places?: SolarPlace[]; birth: SolarPlace; home?: SolarPlace;
  uncertain?: boolean; candidate?: SolarPlace; confirmDate?: string;
};

export function SolarCityCard({ card, question, busy, onSelect, onPeriod }: {
  card: CityPrompt; question: string; busy: boolean;
  onSelect: (p: SolarPlace) => void; onPeriod: (year: number) => void;
}) {
  const [place, setPlace] = useState(card.candidate);
  const [unknown, setUnknown] = useState(!!(card.uncertain || card.candidate?.provisional));
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState(card.candidate ? "candidate" : "");
  const choices = [
    ...(card.candidate ? [{ key: "candidate", title: card.candidate.hint || "Подтвердить город", city: card.candidate }] : []),
    ...(card.places ?? []).filter((city) => city.label !== card.candidate?.label)
      .map((city) => ({ key: city.label, title: city.hint || "Из памяти", city })),
  ];
  if (card.step === "period") {
    return <div data-solar-card className="mx-auto w-full max-w-lg min-w-0">
      <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm">
        <p className="text-sm leading-relaxed">{question}</p>
        {(card.periods ?? []).map((period) => <button type="button" key={period.year} disabled={busy}
          className="flex min-h-12 w-full items-center justify-between rounded-xl border border-border p-3 text-left text-sm hover:border-primary"
          onClick={() => onPeriod(period.year)}>{period.label}</button>)}
      </fieldset>
    </div>;
  }
  return <div data-solar-card className="mx-auto w-full max-w-lg min-w-0 space-y-3">
    <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium text-primary"><MapPin size={17}/>Место встречи соляра</div>
      <p className="text-sm leading-relaxed">{question}</p>
      {choices.map(({key,title,city}) => city && <button type="button" key={key} aria-pressed={mode === key}
        className="flex min-h-12 w-full items-center justify-between rounded-xl border border-border p-3 text-left text-sm aria-pressed:border-primary aria-pressed:bg-primary/10"
        onClick={() => {setMode(key); setPlace(city); setDraft("");}}>
        <span className="min-w-0 break-words"><span className="block text-xs text-muted-foreground">{title}</span>{city.label}</span>
        {mode === key && <Check size={18} className="shrink-0 text-primary"/>}
      </button>)}
      <CityAutocomplete value={draft} placeholder="Другой город" onDraftChange={s => {setDraft(s); setMode("search"); setPlace(undefined);}}
        onChange={(label, lat, lng) => {
          setMode("search"); setDraft(label);
          setPlace(lat != null && lng != null ? { label, lat, lng } : undefined);
        }}/>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={unknown} onChange={e => setUnknown(e.target.checked)}/>Пока не знаю
      </label>
      {unknown && <p className="text-sm text-muted-foreground">Выбери город для предварительного расчёта. Дома, ASC и MC будут условными.</p>}
      <button type="button" disabled={!place || busy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
        onClick={() => place && onSelect({...place, provisional: unknown})}>Продолжить <ArrowRight size={16}/></button>
      <p className="text-xs text-muted-foreground">Можно написать город в чате. Уточнение бесплатно.</p>
    </fieldset>
  </div>;
}
