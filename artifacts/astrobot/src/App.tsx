import React, { useEffect } from "react";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Home from "@/pages/Home";
import Onboarding from "@/pages/Onboarding";
import Chat from "@/pages/Chat";
import YearReadingPreview from "@/pages/YearReadingPreview";
import History from "@/pages/History";
import ProfilePage from "@/pages/ProfilePage";
import AuthCallback from "@/pages/AuthCallback";
import BillingTestPage from "@/pages/BillingTestPage";
import AdminPage from "@/pages/AdminPage";
import SupportPage from "@/pages/SupportPage";
import { ConsentDocument, OfferDocument, PrivacyDocument } from "@/pages/LegalDocumentPage";
import { getSessionId, getAuthHeaders } from "@/lib/session";
import { recordSessionStart } from "@/lib/pwa-hints";
import { useVisualViewport } from "@/hooks/useVisualViewport";
import { AuthProvider } from "@/context/AuthContext";
import { AvatarSyncProvider } from "@/context/AvatarSyncContext";
import { ChatStreamProvider } from "@/hooks/use-chat-stream";
import { TutorialProvider } from "@/context/TutorialContext";
import { TutorialOverlay } from "@/components/tutorial/TutorialOverlay";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { toast } from "@/hooks/use-toast";

const billingTestEnabled = import.meta.env.VITE_ENABLE_BILLING_TEST === "true";

const RECONCILE_SESSION_KEY = 'ab_rec_v1';

/** Тихая проверка незачисленных платежей при старте приложения.
 *  Срабатывает один раз за браузерную сессию. */
function SilentReconcile() {
  const isPaymentReturn = new URLSearchParams(window.location.search).get('payment') === 'success';
  useEffect(() => {
    try {
      if (sessionStorage.getItem(RECONCILE_SESSION_KEY) === '1') return;
      sessionStorage.setItem(RECONCILE_SESSION_KEY, '1');
    } catch {
      return;
    }
    // Chat owns the explicit return, including the pending/credited message.
    if (isPaymentReturn) return;
    fetch('/api/billing/payments/reconcile', {
      method: 'POST',
      headers: getAuthHeaders(),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { applied?: number } | null) => {
        if (data?.applied && data.applied > 0) {
          toast({
            title: 'Баланс пополнен',
            description: `Зачислено ${data.applied} запросов.`,
          });
        }
      })
      .catch(() => {});
  }, [isPaymentReturn]);
  return null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5, // 5 minutes
    }
  }
});

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/onboarding" component={Onboarding} />
      <Route path="/chat/:id?" component={Chat} />
      {import.meta.env.DEV ? <Route path="/preview/year-2027" component={YearReadingPreview} /> : null}
      <Route path="/profile" component={ProfilePage} />
      <Route path="/support" component={SupportPage} />
      <Route path="/offer" component={OfferDocument} />
      <Route path="/privacy" component={PrivacyDocument} />
      <Route path="/consent" component={ConsentDocument} />
      <Route path="/history" component={History} />
      <Route path="/admin" component={AdminPage} />
      <Route path="/auth/callback" component={AuthCallback} />
      {billingTestEnabled ? (
        <Route path="/billing/test" component={BillingTestPage} />
      ) : null}
      <Route component={NotFound} />
    </Switch>
  );
}

/** Wouter: base не должен быть "" — при BASE_URL "/" после trim получалась пустая строка и ломался рендер. */
function viteBaseForRouter(): string {
  const b = import.meta.env.BASE_URL;
  if (b === "/" || b === "") return "/";
  return b.endsWith("/") ? b.slice(0, -1) : b;
}

function App() {
  // Tracks visualViewport → --vvh + --vv-offset-top on <html>.
  // Keyboard open: layout shrinks and shifts up. Keyboard close: scroll reset only.
  useVisualViewport();

  useEffect(() => {
    // Strip ?test=true from URL after session.ts has already read and stored it
    const params = new URLSearchParams(window.location.search);
    if (params.get('test') === 'true') {
      params.delete('test');
      const newSearch = params.toString();
      const newUrl = window.location.pathname + (newSearch ? `?${newSearch}` : '') + window.location.hash;
      window.history.replaceState(null, '', newUrl);
    }
    getSessionId();
    recordSessionStart();
  }, []);

  return (
    <AppErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TutorialProvider>
          <TooltipProvider>
            <WouterRouter base={viteBaseForRouter()}>
              <ChatStreamProvider>
                <AvatarSyncProvider>
                  <SilentReconcile />
                  <Router />
                </AvatarSyncProvider>
              </ChatStreamProvider>
            </WouterRouter>
            <Toaster />
            <TutorialOverlay />
          </TooltipProvider>
        </TutorialProvider>
      </AuthProvider>
    </QueryClientProvider>
    </AppErrorBoundary>
  );
}

const Preview = import.meta.env.DEV && window.location.pathname === `${import.meta.env.BASE_URL}preview/week`
  ? React.lazy(() => import('@/pages/FeedPreview'))
  : null;

export default function Root() {
  return Preview ? <React.Suspense fallback={null}><Preview /></React.Suspense> : <App />;
}
