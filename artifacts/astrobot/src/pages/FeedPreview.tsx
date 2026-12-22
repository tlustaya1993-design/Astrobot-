import React, { useState } from 'react';
import { AppLayout } from '@/components/layout/AppLayout';
import { PersonalFeed } from '@/components/feed/PersonalFeed';
import { sampleSituation, sampleToday, sampleWeek } from '@/components/feed/sample-week';

// Standalone development rehearsal: no profile, payment, API or storage access.
export default function FeedPreview() {
  const [week] = useState(sampleWeek);
  const [saved, setSaved] = useState(true);
  const [chat, setChat] = useState<string | null>(null);
  const [read, setRead] = useState(false);
  const [pending, setPending] = useState('');
  return (
    <AppLayout>
      <div className="min-h-0 flex-1 flex-col" style={{ display: chat == null ? 'flex' : 'none' }}>
        <PersonalFeed sample={week} today={sampleToday} saved={saved ? sampleSituation : null}
          onChat={() => { setPending(''); setChat('Чат · вымышленный профиль'); }}
          onResolve={() => setSaved(false)}
          onSituation={() => { setPending(''); setChat(sampleSituation.question); }}
          onReview={(text, key) => { setPending(key); setChat(text); }}
          reviews={read ? { [`week:${sampleToday}`]: 1 } : {}}
          onRead={() => { setPending(''); setChat('Сохранённый разбор · Возвращаясь к графику, начни с пробного месяца.'); }} />
      </div>
      {chat != null && <section className="mx-auto w-full max-w-md space-y-5 p-5 text-sm">
        <button className="text-primary" onClick={() => setChat(null)}>← Моя лента</button>
        <p>Демо · Чат · никаких реальных списаний</p>
        <p className="rounded-2xl bg-white/5 p-4">{chat}</p>
        {pending && !read && <button className="rounded-xl bg-primary p-3 text-primary-foreground"
          onClick={() => { setRead(true); setChat('Сохранённый разбор · Возвращаясь к графику, начни с пробного месяца.'); }}>
          Подтвердить · 1 запрос из 3
        </button>}
      </section>}
    </AppLayout>
  );
}
