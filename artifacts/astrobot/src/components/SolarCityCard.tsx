import { useEffect, useState } from "react";
import { MapPin, Check, ArrowRight } from "lucide-react";
import { CityAutocomplete } from "@/components/ui/CityAutocomplete";

export type SolarPlace = { label: string; lat: number; lng: number; provisional?: boolean; hint?: string };
export type SolarPeriodChoice = { year: number; label: string; range?: string; title?: string };
export type CityPrompt = {
  original: string; deliveryId: string; step?: "period" | "city"; periods?: SolarPeriodChoice[];
  selectedYear?: number; cityPrompt?: string; unknownLabel?: string; future?: boolean;
  places?: SolarPlace[]; birth: SolarPlace; home?: SolarPlace;
  uncertain?: boolean; candidate?: SolarPlace; confirmDate?: string;
};

function periodRange(period: SolarPeriodChoice) {
  if (period.range) return period.range;
  const parts = period.label.split("—").map((part) => part.trim());
  if (parts.length !== 2) return period.label;
  return parts.map((part) => part.split(".").slice(-2).join(".")).join(" — ");
}

export function SolarCityCard({ card, question, busy, onSelect, onPeriod }: {
  card: CityPrompt; question: string; busy: boolean;
  onSelect: (p: SolarPlace) => void; onPeriod: (year: number) => void;
}) {
  const [place, setPlace] = useState(card.candidate);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState(card.candidate ? "candidate" : "");
  const provisional = !!(card.uncertain || card.candidate?.provisional);
  useEffect(() => {
    setPlace(card.candidate);
    setDraft("");
    setMode(card.candidate ? "candidate" : "");
  }, [card.deliveryId, card.selectedYear, card.candidate?.label, card.candidate?.lat, card.candidate?.lng, card.confirmDate, card.uncertain]);
  const choices = [
    ...(card.candidate ? [{ key: "candidate", title: card.candidate.hint || "Подтвердить город", city: card.candidate }] : []),
    ...(card.places ?? []).filter((city) => city.label !== card.candidate?.label)
      .map((city) => ({ key: city.label, title: city.hint || "Из памяти", city })),
  ];
  const periods = card.periods ?? [];
  const selectedYear = card.selectedYear ?? periods[0]?.year;
  return <div data-solar-card className="mx-auto w-full max-w-lg min-w-0">
    <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-3 text-card-foreground shadow-sm min-[390px]:p-4">
      <div className="flex items-center gap-2 text-sm font-medium text-primary"><MapPin size={17}/>Место встречи соляра</div>
      {periods.length > 0 && !card.confirmDate && <>
        <p className="text-sm leading-relaxed">Какой соляр смотрим?</p>
        <div className="grid grid-cols-2 gap-2">
          {periods.map((period) => {
            const selected = period.year === selectedYear;
            return <button type="button" key={period.year} disabled={busy} aria-pressed={selected}
              className={`flex min-h-14 min-w-0 items-start gap-2 rounded-xl border p-2.5 text-left ${selected ? "border-primary bg-primary/10" : "border-border bg-transparent"}`}
              onClick={() => { if (!selected) onPeriod(period.year); }}>
              <span className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${selected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/50"}`}>
                {selected && <Check size={12} strokeWidth={3}/>}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-tight">{period.title || period.label}</span>
                <span className="mt-1 block text-[11px] leading-tight text-muted-foreground">{periodRange(period)}</span>
              </span>
            </button>;
          })}
        </div>
      </>}
      <p className="text-sm leading-relaxed">{card.confirmDate ? question : "Выберите город, в котором вы встретили или планируете встретить свой ДР. Если пока не знаете точно, укажите предполагаемый город."}</p>
      {choices.map(({key,title,city}) => city && <button type="button" key={key} aria-pressed={mode === key}
        className="flex min-h-12 w-full items-center justify-between rounded-xl border border-border p-3 text-left text-sm aria-pressed:border-primary aria-pressed:bg-primary/10"
        onClick={() => {setMode(key); setPlace(city); setDraft("");}}>
        <span className="min-w-0 break-words"><span className="block text-xs text-muted-foreground">{title}</span>{city.label}</span>
        {mode === key && <Check size={18} className="shrink-0 text-primary"/>}
      </button>)}
      <CityAutocomplete value={draft} placeholder="Выбрать город" onDraftChange={s => {setDraft(s); setMode("search"); setPlace(undefined);}}
        onChange={(label, lat, lng) => {
          setMode("search"); setDraft(label);
          setPlace(lat != null && lng != null ? { label, lat, lng } : undefined);
        }}/>
      <button type="button" disabled={!place || busy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
        onClick={() => place && onSelect({...place, provisional})}>Продолжить <ArrowRight size={16}/></button>
      <p className="text-xs text-muted-foreground">Место встречи ДР влияет на расчёт соляра. При изменении города прогноз можно пересчитать.</p>
    </fieldset>
  </div>;
}
