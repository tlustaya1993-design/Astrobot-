import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

interface TimeInputProps {
  value: string; // HH:MM
  onChange: (time: string) => void;
  onFocus?: (el: HTMLInputElement) => void;
  disabled?: boolean;
  className?: string;
}

function isValidTime(hours: number, minutes: number): boolean {
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function formatTime(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

export function TimeInput({ value, onChange, onFocus, disabled, className }: TimeInputProps) {
  const [display, setDisplay] = useState(value);
  const [error, setError] = useState('');

  useEffect(() => {
    setDisplay(value);
    if (!value) setError('');
  }, [value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatTime(e.target.value);
    setDisplay(formatted);
    setError('');

    if (formatted.length === 5) {
      const [hoursRaw, minutesRaw] = formatted.split(':');
      const hours = parseInt(hoursRaw, 10);
      const minutes = parseInt(minutesRaw, 10);
      if (!isValidTime(hours, minutes)) {
        setError('Некорректное время');
        onChange('');
      } else {
        onChange(`${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`);
      }
    } else {
      onChange('');
    }
  };

  return (
    <div>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={display}
        onChange={handleChange}
        onFocus={(e) => onFocus?.(e.currentTarget)}
        placeholder="ЧЧ:ММ"
        maxLength={5}
        disabled={disabled}
        lang="ru"
        className={cn(
          'w-full bg-card/50 backdrop-blur-sm border rounded-xl text-foreground',
          'focus:outline-none focus:ring-1 transition-all duration-300 px-4 py-3 text-base',
          'disabled:opacity-60',
          error
            ? 'border-red-500 focus:border-red-500 focus:ring-red-500/50'
            : 'border-border focus:border-primary focus:ring-primary/50',
          className,
        )}
      />
      {error && (
        <p className="text-red-400 text-xs mt-1 pl-1">{error}</p>
      )}
    </div>
  );
}
