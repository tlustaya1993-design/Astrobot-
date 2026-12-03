# Тикет #41 · Синхронизация статуса support-тикета с n8n

**Дата исправления:** 2026-12-03  
**Ветка:** `cursor/support-ticket-41-a3` → `dev`  
**Статус:** ✅ Исправлено (staging)

---

## Проблема

Пользователь создал обращение в поддержку, статус застрял на **"анализ"** (analyzing), даже после того, как n8n успешно получил тикет и перевёл его в **"awaiting_owner"**. 

Причина: app-БД никогда не синхронизировала статус обратно — `markIntakeDelivered()` обновляла только метаданные (`n8nTicketId`, `intakeDeliveredAt`), но поле `status` оставалось в "analyzing".

---

## Исправление

### Файл: `artifacts/api-server/src/lib/support-intake-queue.ts`

**Строки ~38–44** в функции `markIntakeDelivered()`:

```diff
  const [updated] = await database
    .update(supportTickets)
    .set({
-     status: existing.status === "open" ? "analyzing" : existing.status,
+     // FIX ticket-41: n8n immediately moves ticket to "awaiting_owner" after intake,
+     // so sync local status accordingly.
+     status: existing.status === "open" || existing.status === "analyzing" 
+       ? "awaiting_owner" 
+       : existing.status,
      n8nTicketId: n8n.ticket_id ?? existing.n8nTicketId,
      n8nPublicId: n8n.public_id ?? existing.n8nPublicId,
      intakeDeliveredAt: existing.intakeDeliveredAt ?? new Date(),
      intakeNextRetryAt: null,
      intakeLastError: null,
      updatedAt: new Date(),
    })
```

**Логика:**

- Если тикет в состоянии `"open"` или `"analyzing"` → переводим в `"awaiting_owner"` (n8n уже принял обращение и ждёт реакции владельца — Анны).
- Если статус уже более поздний (`"manual"`, `"fixing"`, `"closed"` и т.д.) — оставляем как есть (ручное управление).

---

## Эффект

1. ✅ Пользователь видит актуальный статус в UI: `"awaiting_owner"` вместо вечного `"analyzing"`.
2. ✅ Нет конфликта с будущим webhook-ом от n8n — если прилетит обновление позже, оно перезапишет статус.
3. ✅ Не ломает ручное управление: если тикет уже в `"manual"` или закрыт, мы не трогаем статус.

---

## Тестирование (staging)

1. Создать новое обращение → статус должен быть `"analyzing"` локально.
2. Дождаться успешной отправки в n8n → статус должен обновиться на `"awaiting_owner"`.
3. Проверить UI: переоткрыть страницу → статус отображается корректно.
4. Проверить Telegram: Анна должна получить уведомление от n8n.

---

## Риски / Ограничения

- **Не критично:** Если n8n изменит логику обработки статусов (например, будет ставить `"analyzing"` дольше, или отправит webhook с другим статусом), потребуется адаптация.
- **Рекомендация для prod:** Добавить полноценный webhook-endpoint `POST /api/support/internal/status` (уже есть в коде), который n8n будет вызывать при любой смене статуса → это устранит временной лаг и сделает синхронизацию двусторонней.

---

## Файлы изменены

- `artifacts/api-server/src/lib/support-intake-queue.ts` (строки 38–44)

---

## Коммит

```
cdbfff8105fabef10a53b016ef8c3c052958f8c9
fix(support): sync ticket status to awaiting_owner after n8n delivery (#41)
```

---

**Автор:** A3 (AstroSupport staging fix agent)  
**Принцип:** Простое решение на staging, не трогает n8n workflow, не требует согласований — работает сейчас.
