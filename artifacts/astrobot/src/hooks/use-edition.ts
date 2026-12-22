import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAuthHeaders, getSessionId } from '@/lib/session';
import { feedKey, readDays, utcDate, writeDay, type Edition } from '@/lib/personal-feed';

export function useEdition(enabled = true) {
  const [day, setDay] = useState(utcDate);
  const session = getSessionId();
  useEffect(() => {
    const refresh = () => { if (!document.hidden) setDay(utcDate()); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const query = useQuery({
    queryKey: ['daily-forecast', session, day],
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<Edition> => {
      const key = feedKey(session);
      const cached = readDays(key)[day]?.edition;
      if (cached?.date === day && cached.text && cached.moonPhase?.emoji) return cached;
      const res = await fetch(`${import.meta.env.BASE_URL}api/openai/daily-forecast`, { headers: getAuthHeaders() });
      if (!res.ok) throw new Error('Forecast unavailable');
      const edition: Edition = await res.json();
      if (!edition.text?.trim() || !edition.moonPhase?.emoji || session !== getSessionId()) throw new Error('Invalid forecast');
      edition.date ||= day;
      // A first read in chat counts too, even if the feed is never opened.
      if (edition.moonPhase.name) {
        try { writeDay(key, edition.date, { edition }); } catch { /* feed reports storage errors */ }
      }
      return edition;
    },
  });
  return { day, ...query };
}
