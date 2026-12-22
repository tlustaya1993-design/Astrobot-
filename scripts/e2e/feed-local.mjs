// Run against a local Vite dev server. No real profiles, model calls or payments.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = 'http://localhost:5174';
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
try {
  for (const width of [390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 568 },
      isMobile: true, hasTouch: true, serviceWorkers: 'block',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const today = new Date().toISOString().slice(0, 10);
    const profile = { id: 1, onboardingDone: false, freeLimit: 3, freeRemaining: 3, remaining: 3, requestsBalance: 0 };
    const conv = { id: 8, title: 'Разбор', contactId: null, createdAt: new Date().toISOString(), messages: [] };
    let forecasts = 0, sends = 0, applied = 0, reconciled = 0, checkout = 0;
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      const path = url.pathname;
      if (!path.startsWith('/api/')) return route.continue();
      const json = (body, status = 200) => route.fulfill({ status, json: body });
      if (path === '/api/users/me') {
        if (req.method() === 'PUT') Object.assign(profile, req.postDataJSON(), { onboardingDone: true });
        return json(profile);
      }
      if (path === '/api/openai/daily-forecast') {
        forecasts++;
        return json({ date: today, text: 'Начни с одного дела.', basis: ['Расчёт'], week: 'Оставь время на встречу.',
          energy: 'Попробуй поделиться идеей.', rest: 'Встреча может подождать.', moonPhase: { emoji: '☾', name: 'Луна' } });
      }
      if (path === '/api/openai/feed-days') return json({ chatDates: [today], calendar: { '2026-01-01': 'Общая заметка' } });
      if (path === '/api/contacts') return json([]);
      if (path === '/api/billing/payments/create') {
        const { returnUrl } = req.postDataJSON();
        assert.equal(returnUrl, `${base}/chat/8`);
        return json({ confirmationUrl: `${returnUrl}?payment=${++checkout === 1 ? 'cancel' : 'success'}` });
      }
      if (path === '/api/billing/payments/reconcile') {
        if (!checkout) return json({ applied: 0 }); // app startup, before any payment
        reconciled++;
        profile.remaining = profile.requestsBalance = applied;
        return json({ applied });
      }
      if (path === '/api/openai/conversations') return json(req.method() === 'POST' ? conv : conv.messages.length ? [conv] : []);
      if (path === '/api/openai/conversations/8') return json(conv);
      if (path === '/api/openai/conversations/8/messages') {
        sends++;
        profile.remaining = profile.freeRemaining = 0;
        const content = req.postDataJSON().content;
        const createdAt = new Date().toISOString();
        conv.messages = [{ id: 1, role: 'user', content, createdAt }, { id: 2, role: 'assistant', content: 'Результат разбора.', createdAt }];
        return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"content":"Результат разбора."}\n\ndata: [DONE]\n\n' });
      }
      return json({ ok: true });
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const text = value => page.getByText(value, { exact: true }).first();
    try {
      await page.goto(`${base}/preview/week`);
      await button('Всё хорошо').first().click();
      await page.getByText(/Если есть желание, запиши/).first().waitFor();
      await page.getByLabel('Поиск по ленте').fill('подруге');
      await text('Позвонила подруге').waitFor();
      await button('Сбросить').click();
      await page.getByLabel('Дата ленты').fill('2026-12-30');
      await page.getByText(/нет нового заметного/).waitFor();
      await button('Итоги').click();
      await page.getByRole('img', { name: 'Дней с записями: 3 из 31' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await button('Все').click();
      await button('Подготовить вопрос в чате').click();
      await button('Подтвердить · 1 запрос из 3').click();
      await button('← Моя лента').click();
      await button('Читать сохранённый разбор').click();
      assert.equal(forecasts + sends + checkout + reconciled, 0);
      await page.goto(`${base}/onboarding?test=true`);
      await button('Свой вопрос').click();
      await button('Продолжить').click();
      await page.getByPlaceholder('ДД.ММ.ГГГГ').fill('15051991');
      await page.getByRole('checkbox').first().check();
      await button('Далее').click();
      await page.getByPlaceholder('Начните вводить город…').fill('Казань');
      await page.getByRole('button', { name: /Казань/ }).first().click();
      await page.getByRole('checkbox').last().check();
      await button('Построить карту').click();
      await text('Начни с одного дела.').waitFor();
      await button('Моя лента').click();
      await text('Небо дня · Общая заметка').waitFor();
      await button('Устала').click();
      await text('Встреча может подождать.').waitFor();
      await button('Моя запись').click();
      await page.getByLabel('Моя запись', { exact: true }).fill('Локальная заметка');
      await button('Сохранить в дневнике').click();
      await button('Подготовить вопрос в чате').click();
      await page.getByText(/Этот вопрос: 1/).first().waitFor();
      assert.equal(sends, 0);
      await page.locator('form[data-tutorial-id=chat-input] button[type=submit]').click();
      await page.waitForURL('**/chat/8');
      await button('Через 3 дня').click();
      await button('Моя лента').click();
      await text('Локальная заметка').waitFor();
      await button('Читать сохранённый разбор').click();
      assert.equal(sends, 1);
      assert.equal(forecasts, 1);
      await button('Моя лента').click();
      await page.locator('summary').filter({ hasText: 'Сохранённая ситуация' }).click();
      await button('Продолжить в чате').click();
      assert.match(await page.locator('form textarea').inputValue(), /Вернёмся к вопросу/);
      await page.locator('form textarea').fill('Продолжить после оплаты');
      for (const result of ['cancel', 'success']) {
        await button('Пополнить пакет').click();
        if (!checkout) await page.getByPlaceholder('you@example.com').fill('guest@example.invalid');
        await page.getByRole('checkbox').last().check();
        await page.getByRole('button', { name: /Оплатить — Старт/ }).click();
        if (result === 'cancel') await page.waitForURL('**/chat/8?payment=cancel');
        else await page.getByText(/Зачисление пока не подтверждено/).first().waitFor();
        assert.equal(await page.locator('form textarea').inputValue(), 'Продолжить после оплаты');
        assert.equal(sends, 1);
        assert.equal(reconciled, result === 'cancel' ? 0 : 1);
      }
      applied = 10;
      await button('Проверить ещё раз').click();
      await page.getByText(/Зачислено: \+10/).first().waitFor();
      assert.equal(await page.locator('form textarea').inputValue(), 'Продолжить после оплаты');
      assert.equal(sends, 1);
      await button('Моя лента').click();
      await page.locator('summary').filter({ hasText: 'Сохранённая ситуация' }).click();
      await button('Закрыть тему').click();
      await page.reload();
      await button('Моя лента').click();
      assert.equal(await page.getByText(/Сохранённая ситуация/).count(), 0);
      assert.deepEqual(errors, []);
      assert.equal(forecasts, 1);
      console.log(`${width}: sample week → onboarding → forecast → diary → 1 send → reopen → cancel/pending/credited → close situation OK`);
    } catch (e) {
      console.error(width, page.url(), (await page.locator('body').innerText()).slice(-650), errors);
      throw e;
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
