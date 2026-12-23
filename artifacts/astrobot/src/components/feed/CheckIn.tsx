import React, { useEffect, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { dayTitle, utcDate, type Mark, type Edition } from '@/lib/personal-feed';
import type { SavedSituation } from '@/lib/saved-situation';

const panel = 'space-y-3 rounded-2xl border border-white/10 bg-white/[.035] p-4 text-sm leading-relaxed';
const button = 'rounded-xl border border-primary/25 px-3 py-2 text-[13px] text-primary aria-pressed:bg-primary/15';

export function CheckIn({ day, value, edition, onSave }: {
  day: string; value?: Mark; edition?: Edition;
  onSave: (day: string, value?: Mark) => boolean;
}) {
  const [note, setNote] = useState(value?.note || '');
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setNote(value?.note || ''); }, [editing, value?.note]);
  return (
    <div className={panel}>
      <h2 className="font-medium">Как ты сегодня?</h2>
      <div className="flex flex-wrap gap-2">
        {(['energy', 'rest'] as const).map(mood => (
          <button key={mood} className={button} aria-pressed={value?.mood === mood} onClick={() => {
            const next = value?.mood === mood ? undefined : mood;
            onSave(day, next || value?.note ? { ...value, mood: next } : undefined);
          }}>{mood === 'energy' ? 'Всё хорошо' : 'Устала'}</button>
        ))}
        <button className={button} onClick={() => setEditing(!editing)}>{editing ? 'Отмена' : value?.note ? 'Изменить' : 'Моя запись'}</button>
      </div>
      {value?.mood && edition?.[value.mood] && <p aria-live="polite">{edition[value.mood]}</p>}
      {editing ? <>
        <textarea className="w-full rounded-xl bg-black/15 p-3" aria-label="Моя запись" rows={3}
          placeholder="Что хочется сохранить из этого дня?" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} />
        <button className={button} disabled={!note.trim()} onClick={() => {
          if (onSave(day, { ...value, note: note.trim() })) setEditing(false);
        }}>Сохранить в дневнике</button>
      </> : value?.note && <p className="whitespace-pre-wrap break-words">{value.note}</p>}
      <p className="text-xs text-muted-foreground">По желанию · только в этом браузере · без списания</p>
      {value && <button className="text-xs text-muted-foreground" onClick={() => {
        if (onSave(day)) setEditing(false);
      }}>Удалить запись</button>}
    </div>
  );
}

export function SituationCard({ saved, onOpen, onResolve, onNote }: {
  saved: SavedSituation; onOpen: () => void; onResolve: () => void; onNote: (note: string) => boolean;
}) {
  const [note, setNote] = useState('');
  const [written, setWritten] = useState(false);
  return (
    <details className={panel}>
      <summary className="cursor-pointer text-primary">
        <LockKeyhole className="mr-1 inline size-4" />Сохранённая ситуация · {dayTitle(utcDate(new Date(saved.checkAt)))}
      </summary>
      <p className="break-words">{saved.question}</p>
      <textarea className="w-full rounded-xl bg-black/15 p-3" aria-label="Что изменилось?" rows={2}
        placeholder="Что изменилось?" value={note} maxLength={500}
        onChange={e => { setNote(e.target.value); setWritten(false); }} />
      <div className="flex flex-wrap gap-2">
        <button className={`${button} disabled:opacity-50`} disabled={!note.trim()} onClick={() => {
          if (onNote(note.trim())) { setNote(''); setWritten(true); }
        }}>В дневник</button>
        <button className={button} onClick={onOpen}>Продолжить в чате</button>
        <button className={button} onClick={onResolve}>Закрыть тему</button>
      </div>
      <p className="text-xs text-muted-foreground">{written ? 'Сохранено. ' : ''}Запись не отправляется в чат. Закрытая тема больше не появится в ленте.</p>
    </details>
  );
}
