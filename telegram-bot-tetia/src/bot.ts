import { Bot, InlineKeyboard, session, type Context, type SessionFlavor } from "grammy";
import { requestYearReading } from "./api.js";

type Step = "year" | "month" | "day" | "time" | "city" | "confirm";

interface SessionData {
  step: Step;
  birthYear?: number;
  birthMonth?: number;
  birthDate?: string;
  birthTime?: string | null;
  birthCity?: string;
  submitting?: boolean;
}

export type BotContext = Context & SessionFlavor<SessionData>;

const TIME_UNKNOWN = "tu";
const FINALE_CAPTION =
  "🎙 <i>Так. Всё, я ему отправила. Он сейчас всё рассчитает и пришлёт. Я тебя ему передаю. Я за тебя спокойна. Он надёжный, дотошный, я у него всё спрашиваю уже пару лет. Я поеду по делам, а ты отдыхай здесь спокойно и поболтай с помощником. Ну? Не дадим засранцам испортить твой Новый год, да? Всё, я поехала. Обняла тебя. На связи, дорогая.</i>";
const MIN_YEAR = 1940;
const YEARS_PER_PAGE = 12;

const MONTHS = [
  "янв", "фев", "мар", "апр", "май", "июн",
  "июл", "авг", "сен", "окт", "ноя", "дек",
] as const;

function appOrigin(): string {
  return (process.env.PUBLIC_APP_URL?.trim() || "https://astroai.site").replace(/\/+$/, "");
}

function startText(): string {
  const origin = appOrigin();
  return [
    "Здравствуйте. Я помощник Тёти.",
    "",
    "Мне нужны дата, время и город рождения — я передам их её знакомому. Он человек педантичный: разложит год по полочкам и без лишней лирики.",
    "",
    "Выберите год рождения кнопками ниже.",
    "",
    "Вводя дату рождения, вы соглашаетесь с публичной офертой и политикой конфиденциальности:",
    `${origin}/offer`,
    `${origin}/privacy`,
  ].join("\n");
}

function emptySession(): SessionData {
  return { step: "year" };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function yearKeyboard(page: number): InlineKeyboard {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let year = current; year >= MIN_YEAR; year -= 1) years.push(year);
  const pages = Math.ceil(years.length / YEARS_PER_PAGE);
  const safePage = Math.max(0, Math.min(page, pages - 1));
  const slice = years.slice(safePage * YEARS_PER_PAGE, (safePage + 1) * YEARS_PER_PAGE);
  const kb = new InlineKeyboard();
  slice.forEach((year, index) => {
    kb.text(String(year), `y:${year}`);
    if (index % 3 === 2) kb.row();
  });
  if (slice.length % 3 !== 0) kb.row();
  if (safePage < pages - 1) kb.text("← РАНЬШЕ", `yp:${safePage + 1}`);
  if (safePage > 0) kb.text("ПОЗЖЕ →", `yp:${safePage - 1}`);
  return kb;
}

function monthKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  MONTHS.forEach((label, index) => {
    kb.text(label, `m:${index + 1}`);
    if (index % 4 === 3) kb.row();
  });
  kb.text("← к году", "back:year");
  return kb;
}

function dayKeyboard(year: number, month: number): InlineKeyboard {
  const count = daysInMonth(year, month);
  const kb = new InlineKeyboard();
  for (let day = 1; day <= count; day += 1) {
    kb.text(String(day), `d:${day}`);
    if (day % 7 === 0) kb.row();
  }
  if (count % 7 !== 0) kb.row();
  kb.text("← к месяцу", "back:month");
  return kb;
}

function timeKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Точное время не знаю", TIME_UNKNOWN);
}

function summaryKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Всё верно", "ok").text("Исправить ошибку", "fix");
}

function fixKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Дату", "fix:date")
    .text("Время", "fix:time")
    .text("Город", "fix:city")
    .row()
    .text("Заполнить заново", "fix:reset");
}

function formatBirthDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

/** Свободный ввод времени: `7:04`, `7.04`, `7,04`, `7-04`, `7 04`, `0704`, `704`. */
export function parseTypedBirthTime(raw: string): string | null {
  const text = raw.trim();
  const separated = /^(\d{1,2})\s*[:.,\-]\s*(\d{2})$/.exec(text) ?? /^(\d{1,2})\s+(\d{2})$/.exec(text);
  const compact = /^(\d{3,4})$/.exec(text);
  let hours: number;
  let minutes: number;
  if (separated) {
    hours = Number(separated[1]);
    minutes = Number(separated[2]);
  } else if (compact) {
    const digits = compact[1].padStart(4, "0");
    hours = Number(digits.slice(0, 2));
    minutes = Number(digits.slice(2));
  } else {
    return null;
  }
  if (hours > 23 || minutes > 59) return null;
  return `${pad(hours)}:${pad(minutes)}`;
}

async function askYear(ctx: BotContext, mode: "start" | "pick" = "start"): Promise<void> {
  ctx.session.step = "year";
  const text = mode === "start" ? startText() : "Выберите год рождения.";
  await ctx.reply(text, { reply_markup: yearKeyboard(0) });
}

async function askMonth(ctx: BotContext): Promise<void> {
  ctx.session.step = "month";
  await ctx.reply(`Год ${ctx.session.birthYear}. Теперь месяц.`, { reply_markup: monthKeyboard() });
}

async function askDay(ctx: BotContext): Promise<void> {
  const year = ctx.session.birthYear;
  const month = ctx.session.birthMonth;
  if (!year || !month) return;
  ctx.session.step = "day";
  await ctx.reply(`${MONTHS[month - 1]} ${year}. Теперь число.`, {
    reply_markup: dayKeyboard(year, month),
  });
}

async function askTime(ctx: BotContext): Promise<void> {
  ctx.session.step = "time";
  ctx.session.birthTime = undefined;
  await ctx.reply(
    "Во сколько родилась? Напиши время, например 07:04 или 0704. Если точное время не знаешь — жми кнопку ниже.",
    { reply_markup: timeKeyboard() },
  );
}

async function askCity(ctx: BotContext): Promise<void> {
  ctx.session.step = "city";
  await ctx.reply("Ага, теперь еще город рождения?");
}

function draftReady(session: SessionData): session is SessionData & {
  birthDate: string;
  birthCity: string;
  birthTime: string | null;
} {
  return Boolean(session.birthDate && session.birthCity && session.birthTime !== undefined);
}

async function showSummary(ctx: BotContext): Promise<void> {
  if (!draftReady(ctx.session)) {
    await askYear(ctx);
    return;
  }
  ctx.session.step = "confirm";
  const timeLabel = ctx.session.birthTime ?? "Неизвестно";
  await ctx.reply(
    [
      "Проверь: правильно все?",
      "",
      `Дата рождения: ${formatBirthDate(ctx.session.birthDate)}`,
      `Время рождения: ${timeLabel}`,
      `Город: ${ctx.session.birthCity}`,
    ].join("\n"),
    { reply_markup: summaryKeyboard() },
  );
}

async function afterTime(ctx: BotContext): Promise<void> {
  if (ctx.session.birthCity) {
    await showSummary(ctx);
    return;
  }
  await askCity(ctx);
}

async function sendFinaleNote(ctx: BotContext): Promise<void> {
  const fileId = process.env.FINALE_VIDEO_NOTE_ID?.trim();
  if (fileId) {
    try {
      await ctx.replyWithVideoNote(fileId);
    } catch (err) {
      console.error("finale video note failed", err);
    }
  }
  await ctx.reply(FINALE_CAPTION, { parse_mode: "HTML" });
}

async function pulseTyping(ctx: BotContext, until: Promise<unknown>): Promise<void> {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  let done = false;
  void until.finally(() => {
    done = true;
  });
  while (!done) {
    await ctx.api.sendChatAction(chatId, "typing").catch(() => undefined);
    if (done) return;
    await Promise.race([
      until.then(() => undefined, () => undefined),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  }
}

async function deleteHourglass(ctx: BotContext, messageId: number | undefined): Promise<void> {
  if (messageId == null || !ctx.chat) return;
  await ctx.api.deleteMessage(ctx.chat.id, messageId).catch(() => undefined);
}

async function submit(ctx: BotContext): Promise<void> {
  if (!draftReady(ctx.session)) {
    ctx.session.submitting = false;
    await askYear(ctx);
    return;
  }
  const from = ctx.from;
  if (!from) {
    ctx.session.submitting = false;
    return;
  }

  const apiUrl = process.env.ASTROBOT_API_URL?.trim();
  const secret = process.env.BOT_API_SECRET?.trim();
  if (!apiUrl || !secret) {
    ctx.session.submitting = false;
    await ctx.reply("Связка с AstroBot ещё не настроена. Напишите Тёте, что бот без ключа.");
    return;
  }

  const reading = requestYearReading({
    apiUrl,
    secret,
    telegramId: from.id,
    username: from.username,
    firstName: from.first_name,
    birthDate: ctx.session.birthDate,
    birthTime: ctx.session.birthTime,
    birthCity: ctx.session.birthCity,
  }).then(
    (value) => ({ status: "ok" as const, value }),
    () => ({ status: "error" as const }),
  );
  let settledFlag = false;
  const tracked = reading.then((value) => {
    settledFlag = true;
    return value;
  });
  await sendFinaleNote(ctx).catch((err) => {
    console.error("finale video note failed", err);
  });

  let hourglassId: number | undefined;
  if (!settledFlag) {
    const hourglass = await ctx.reply("⏳");
    hourglassId = hourglass.message_id;
    await pulseTyping(ctx, tracked);
  }

  const settled = await tracked;
  await deleteHourglass(ctx, hourglassId);
  if (settled.status === "error") {
    ctx.session.submitting = false;
    ctx.session.step = "city";
    await ctx.reply("Связь с знакомым Тёти оборвалась. Напишите город ещё раз через минуту.");
    return;
  }
  const result = settled.value;

  if (!result.ok) {
    ctx.session.submitting = false;
    if (result.code === "CITY_NOT_FOUND") {
      ctx.session.step = "city";
      await ctx.reply(
        "Такой населённый пункт на карте не находится. Напишите, пожалуйста, ближайший крупный город — иначе координаты будут гаданием, а не расчётом.",
      );
      return;
    }
    ctx.session.step = "city";
    await ctx.reply("Не получилось передать данные. Напишите город ещё раз через минуту.");
    return;
  }

  const redirectUrl = result.redirectUrl;
  resetSession(ctx);

  const keyboard = new InlineKeyboard().url("Открыть прогноз на 2027", redirectUrl);
  await ctx.reply(
    "Готово, милая✨",
    { reply_markup: keyboard },
  );
}

function resetSession(ctx: BotContext): void {
  ctx.session.step = "year";
  ctx.session.birthYear = undefined;
  ctx.session.birthMonth = undefined;
  ctx.session.birthDate = undefined;
  ctx.session.birthTime = undefined;
  ctx.session.birthCity = undefined;
  ctx.session.submitting = false;
}

export function createTetiaBot(token: string): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);
  bot.use(session({ initial: emptySession }));

  bot.command("start", async (ctx) => {
    resetSession(ctx);
    await askYear(ctx);
  });

  bot.callbackQuery(/^yp:\d+$/, async (ctx) => {
    const page = Number(ctx.callbackQuery.data.slice(3));
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: yearKeyboard(page) });
  });

  bot.callbackQuery(/^y:\d{4}$/, async (ctx) => {
    const year = Number(ctx.callbackQuery.data.slice(2));
    const current = new Date().getFullYear();
    await ctx.answerCallbackQuery();
    if (year < MIN_YEAR || year > current) return;
    ctx.session.birthYear = year;
    await askMonth(ctx);
  });

  bot.callbackQuery(/^m:\d{1,2}$/, async (ctx) => {
    const month = Number(ctx.callbackQuery.data.slice(2));
    await ctx.answerCallbackQuery();
    if (!ctx.session.birthYear || month < 1 || month > 12) return;
    ctx.session.birthMonth = month;
    await askDay(ctx);
  });

  bot.callbackQuery(/^d:\d{1,2}$/, async (ctx) => {
    const day = Number(ctx.callbackQuery.data.slice(2));
    const year = ctx.session.birthYear;
    const month = ctx.session.birthMonth;
    await ctx.answerCallbackQuery();
    if (!year || !month || day < 1 || day > daysInMonth(year, month)) return;
    ctx.session.birthDate = `${year}-${pad(month)}-${pad(day)}`;
    if (ctx.session.birthCity && ctx.session.birthTime !== undefined) {
      await showSummary(ctx);
      return;
    }
    await askTime(ctx);
  });

  bot.callbackQuery(TIME_UNKNOWN, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.session.birthDate) return;
    ctx.session.birthTime = null;
    await afterTime(ctx);
  });

  bot.callbackQuery("ok", async (ctx) => {
    if (ctx.session.submitting) {
      await ctx.answerCallbackQuery();
      return;
    }
    if (!draftReady(ctx.session)) {
      await ctx.answerCallbackQuery();
      await askYear(ctx);
      return;
    }
    ctx.session.submitting = true;
    await ctx.answerCallbackQuery();
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() });
    } catch {
      // Сверка уже без кнопок — запрос всё равно один.
    }
    await submit(ctx);
  });

  bot.callbackQuery("fix", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.submitting) return;
    try {
      await ctx.editMessageText("Что именно нужно поправить?", { reply_markup: fixKeyboard() });
    } catch {
      await ctx.reply("Что именно нужно поправить?", { reply_markup: fixKeyboard() });
    }
  });

  bot.callbackQuery("fix:date", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.submitting) return;
    await askYear(ctx, "pick");
  });

  bot.callbackQuery("fix:time", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.submitting) return;
    await askTime(ctx);
  });

  bot.callbackQuery("fix:city", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.submitting) return;
    await askCity(ctx);
  });

  bot.callbackQuery("fix:reset", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.submitting) return;
    resetSession(ctx);
    await askYear(ctx);
  });

  bot.callbackQuery("back:year", async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.session.step = "year";
    await ctx.reply("Выберите год рождения.", { reply_markup: yearKeyboard(0) });
  });

  bot.callbackQuery("back:month", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!ctx.session.birthYear) return;
    await askMonth(ctx);
  });

  bot.on("message:video_note", async (ctx) => {
    await ctx.reply(`FINALE_VIDEO_NOTE_ID=${ctx.message.video_note.file_id}`);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;

    if (ctx.session.step === "time") {
      const parsed = parseTypedBirthTime(text);
      if (!parsed) {
        await ctx.reply("Не разобрала цифры, дорогая. Напиши в формате ЧЧ:ММ, например 07:04.");
        return;
      }
      ctx.session.birthTime = parsed;
      await afterTime(ctx);
      return;
    }

    if (ctx.session.step !== "city") {
      await ctx.reply("Здесь нужно нажать кнопку под предыдущим сообщением, не писать цифры вручную.");
      return;
    }

    if (text.length < 2) {
      await ctx.reply("Город слишком короткий. Напишите ближайший крупный город.");
      return;
    }
    ctx.session.birthCity = text;
    await showSummary(ctx);
  });

  return bot;
}
