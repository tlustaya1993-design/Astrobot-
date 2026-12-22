import React, { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, getGetMeQueryKey, useGetMe } from '@workspace/api-client-react';
import { getAuthHeaders, getSessionId } from '@/lib/session';
import { markSkipIntroPopups } from '@/lib/pwa-hints';
import { readTetiaEntry } from '@/lib/tetia-entry';
import { Button } from '@/components/ui/button';

const BOOT_TIMEOUT_MS = 20_000;

function isDbWarmupError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 503;
}

function isNetworkishError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof TypeError) return true;
  const msg = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|load failed|aborted/i.test(msg);
}

export default function Home() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const [bootTimedOut, setBootTimedOut] = useState(false);

  const { data: user, isLoading, isFetching, error, refetch } = useGetMe({
    request: { headers: getAuthHeaders() },
    query: {
      queryKey: getGetMeQueryKey(),
      retry(failureCount, err) {
        return isDbWarmupError(err) && failureCount < 12;
      },
      retryDelay(attempt) {
        return Math.min(attempt * 3000, 5000);
      },
      staleTime: 0,
    },
  });

  useEffect(() => {
    const t = window.setTimeout(() => setBootTimedOut(true), BOOT_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, []);

  const warmingUp = isDbWarmupError(error) && (isFetching || isLoading) && !bootTimedOut;
  const bootFailed =
    Boolean(error) &&
    !warmingUp &&
    (isNetworkishError(error) || bootTimedOut || !isDbWarmupError(error));
  const bootReady = !isLoading && !isFetching;

  useEffect(() => {
    if (bootFailed || !bootReady) return;

    const tetia = readTetiaEntry(user);
    if (tetia.skipIntro) markSkipIntroPopups(getSessionId());

    if (user?.onboardingDone) {
      if (tetia.skipIntro && tetia.conversationId) {
        setLocation(`/chat/${tetia.conversationId}`, { replace: true });
      } else {
        setLocation('/chat', { replace: true });
      }
    } else {
      setLocation('/onboarding', { replace: true });
    }
  }, [bootFailed, bootReady, user, setLocation]);

  const handleRetry = () => {
    setBootTimedOut(false);
    void queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
    void refetch();
    window.setTimeout(() => setBootTimedOut(true), BOOT_TIMEOUT_MS);
  };

  if (bootFailed) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center relative overflow-hidden px-6">
        <div className="absolute inset-0 z-0 bg-[radial-gradient(circle_at_20%_10%,rgba(131,58,180,0.22),transparent_45%),radial-gradient(circle_at_80%_90%,rgba(255,196,74,0.12),transparent_40%)]" />
        <div className="relative z-10 flex flex-col items-center text-center max-w-sm gap-4">
          <p className="text-primary tracking-widest font-display uppercase text-sm">
            Сервер не отвечает
          </p>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {isNetworkishError(error)
              ? 'Нет связи с сервером. На Android иногда мешает режим экономии данных или открытие из Telegram — попробуйте Chrome и кнопку ниже.'
              : 'Не удалось загрузить профиль. Обычно это временная проблема с сервером.'}
          </p>
          <Button type="button" className="min-w-[10rem]" onClick={handleRetry}>
            Повторить
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => window.location.reload()}
          >
            Обновить страницу
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center relative overflow-hidden">
      <div className="absolute inset-0 z-0 bg-[radial-gradient(circle_at_20%_10%,rgba(131,58,180,0.22),transparent_45%),radial-gradient(circle_at_80%_90%,rgba(255,196,74,0.12),transparent_40%)]" />
      <div className="relative z-10 flex flex-col items-center">
        <div className="w-16 h-16 border-2 border-primary border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-primary tracking-widest font-display animate-pulse uppercase text-sm">
          {warmingUp ? 'Подключаем базу данных…' : 'Выравниваем звёзды...'}
        </p>
      </div>
    </div>
  );
}
