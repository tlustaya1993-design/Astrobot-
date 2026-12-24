import path from "node:path";
import { fileURLToPath } from "node:url";
import { Bot, InlineKeyboard, InputFile, Keyboard, session, type Context, type SessionFlavor } from "grammy";
import { recordStart, requestYearReading } from "./api.js";

const WELCOME_PHOTO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets", "tetia-welcome.jpg");

type Step = "consent" | "decade" | "year" | "month" | "day" | "time" | "city" | "confirm" | "fix";

interface SessionData {
  step: Step | "source";
  tag?: string;
  birthDecade?: number;
  birthYear?: number;
  birthMonth?: number;
  birthDate?: string;
  birthTime?: string | null;
  birthCity?: string;
  submitting?: boolean;
}

export type BotContext = Context & SessionFlavor<SessionData>;

const FINALE_CAPTION =
  "🎙 <i>Так. Всё, я ему отправила. Он сейчас всё рассчитает и пришлёт. Я тебя ему передаю. Я за тебя спокойна. Он надёжный, дотошный, я у него всё спрашиваю уже пару лет. Я поеду по делам, а ты отдыхай здесь спокойно и поболтай с помощником. Ну? Не дадим засранцам испортить твой Новый год, да? Всё, я поехала. Обняла тебя. На связи, дорогая.</i>";
const MIN_YEAR = 1940;

const MONTHS = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
] as const;

const CONSENT = "Согласна";
const CONFIRM_YES = "Да, всё верно. Отправляй помощнику на расчёт";
const CONFIRM_FIX = "Исправить ошибку";
const FIX_DATE = "Дату";
const FIX_TIME = "Время";
const FIX_CITY = "Город";
const FIX_RESET = "Заполнить заново";
const BACK_DECADE = "← к десятилетию";
const BACK_YEAR = "← к году";
const BACK_MONTH = "← к месяцу";
const TIME_UNKNOWN_TEXT = "Точное время не знаю";

function appOrigin(): string {
  return (process.env.PUBLIC_APP_URL?.trim() || "https://astroai.site").replace(/\/+$/, "");
}

function consentText(): string {
  const origin = appOrigin();
  return [
    "Проходи, тут нам будет удобнее.",
    "",
    `Сначала — формальности: чтобы я могла посмотреть твой прогноз, подтверди согласие с <a href="${origin}/offer">офертой</a> и <a href="${origin}/privacy">политикой</a>.`,
    "",
    "Потом перейдём к данным рождения.",
  ].join("\n");
}

function emptySession(): SessionData {
  return { step: "consent" };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function decadeKeyboard(): Keyboard {
  const current = new Date().getFullYear();
  const newest = Math.floor(current / 10) * 10;
  const oldest = Math.floor(MIN_YEAR / 10) * 10;
  const kb = new Keyboard();
  let col = 0;
  for (let decade = newest; decade >= oldest; decade -= 10) {
    kb.text(`${decade}-е`);
    col += 1;
    if (col % 3 === 0) kb.row();
  }
  if (col % 3 !== 0) kb.row();
  return kb.resized();
}

function yearKeyboard(decade: number): Keyboard {
  const current = new Date().getFullYear();
  const start = Math.max(decade, MIN_YEAR);
  const end = Math.min(decade + 9, current);
  const kb = new Keyboard();
  let col = 0;
  for (let year = end; year >= start; year -= 1) {
    kb.text(String(year));
    col += 1;
    if (col % 4 === 0) kb.row();
  }
  if (col % 4 !== 0) kb.row();
  kb.text(BACK_DECADE);
  return kb.resized();
}

function monthKeyboard(): Keyboard {
  const kb = new Keyboard();
  MONTHS.forEach((label, index) => {
    kb.text(label);
    if (index % 3 === 2) kb.row();
  });
  kb.row().text(BACK_YEAR);
  return kb.resized();
}

function dayKeyboard(year: number, month: number): Keyboard {
  const count = daysInMonth(year, month);
  const kb = new Keyboard();
  for (let day = 1; day <= count; day += 1) {
    kb.text(String(day));
    if (day % 7 === 0) kb.row();
  }
  if (count % 7 !== 0) kb.row();
  kb.text(BACK_MONTH);
  return kb.resized();
}

function timeKeyboard(): Keyboard {
  return new Keyboard().text(TIME_UNKNOWN_TEXT).resized().oneTime();
}

function summaryKeyboard(): Keyboard {
  return new Keyboard().text(CONFIRM_YES).row().text(CONFIRM_FIX).resized().oneTime();
}

function fixKeyboard(): Keyboard {
  return new Keyboard()
    .text(FIX_DATE)
    .text(FIX_TIME)
    .text(FIX_CITY)
    .row()
    .text(FIX_RESET)
    .resized()
    .oneTime();
}

function consentKeyboard(): Keyboard {
  return new Keyboard().text(CONSENT).resized().oneTime();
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

async function askConsent(ctx: BotContext): Promise<void> {
  ctx.session.step = "consent";
  await ctx.replyWithPhoto(new InputFile(WELCOME_PHOTO), {
    caption: consentText(),
    parse_mode: "HTML",
    reply_markup: consentKeyboard(),
  });
}

async function askDecade(ctx: BotContext, mode: "start" | "pick" = "start"): Promise<void> {
  ctx.session.step = "decade";
  const text = mode === "pick"
    ? "Давай ещё раз: в каком десятилетии ты родилась?"
    : "Давай к делу: в каком десятилетии ты родилась?";
  await ctx.reply(text, { reply_markup: decadeKeyboard() });
}

async function askYear(ctx: BotContext): Promise<void> {
  const decade = ctx.session.birthDecade;
  if (decade == null) {
    await askDecade(ctx);
    return;
  }
  ctx.session.step = "year";
  await ctx.reply("Теперь сам год:", { reply_markup: yearKeyboard(decade) });
}

async function askMonth(ctx: BotContext): Promise<void> {
  ctx.session.step = "month";
  await ctx.reply("Теперь месяц рождения:", { reply_markup: monthKeyboard() });
}

async function askDay(ctx: BotContext): Promise<void> {
  const year = ctx.session.birthYear;
  const month = ctx.session.birthMonth;
  if (!year || !month) return;
  ctx.session.step = "day";
  await ctx.reply("Супер, и день рождения:", {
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
    await askDecade(ctx);
    return;
  }
  ctx.session.step = "confirm";
  const timeLabel = ctx.session.birthTime ?? "Неизвестно";
  await ctx.reply(
    [
      "Проверь, всё правильно? ✨",
      "Если да — отправлю своему помощнику на расчёт.",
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
  await ctx.reply(FINALE_CAPTION, {
    parse_mode: "HTML",
    reply_markup: { remove_keyboard: true },
  });
}

async function submit(ctx: BotContext): Promise<void> {
  if (!draftReady(ctx.session)) {
    ctx.session.submitting = false;
    await askDecade(ctx);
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
    tag: ctx.session.tag,
    username: from.username,
    firstName: from.first_name,
    birthDate: ctx.session.birthDate,
    birthTime: ctx.session.birthTime,
    birthCity: ctx.session.birthCity,
  }).then(
    (value) => ({ status: "ok" as const, value }),
    () => ({ status: "error" as const }),
  );
  await sendFinaleNote(ctx).catch((err) => {
    console.error("finale video note failed", err);
  });
  const pause = sleep(15_000);
  const settled = await reading;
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
  await pause;
  resetSession(ctx);

  const keyboard = new InlineKeyboard().url("Открыть прогноз на 2027", redirectUrl);
  await ctx.reply(
    ["Готово, милая ✨", "", "Заходи, смотри, задавай ему вопросы. Он — профи в своём деле."].join("\n"),
    { reply_markup: keyboard },
  );
}

function resetSession(ctx: BotContext): void {
  ctx.session.step = "consent";
  ctx.session.birthDecade = undefined;
  ctx.session.tag = undefined;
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
    if (!ctx.from) return;
    resetSession(ctx);
    const tag = ctx.match.trim();
    ctx.session.tag = /^(yt|tt|ig)_[a-z0-9_-]{1,61}$/.test(tag) ? tag : "direct";
    const [, stored] = await Promise.all([askConsent(ctx), recordStart(ctx.from.id, ctx.session.tag)]);
    if (stored) ctx.session.tag = stored;
  });

  bot.on("message:video_note", async (ctx) => {
    await ctx.reply(`FINALE_VIDEO_NOTE_ID=${ctx.message.video_note.file_id}`);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;

    if (ctx.session.step === "consent") {
      if (text !== CONSENT) {
        await ctx.reply("Нажми «Согласна», дорогая.", { reply_markup: consentKeyboard() });
        return;
      }
      if (!ctx.session.tag || ctx.session.tag === "direct") {
        ctx.session.step = "source";
        await ctx.reply("Дорогая, а где ты меня нашла?", {
          reply_markup: new Keyboard().text("TikTok").text("YouTube").text("Instagram")
            .row().text("Пропустить").resized().oneTime(),
        });
        return;
      }
      await askDecade(ctx);
      return;
    }

    if (ctx.session.step === "source") {
      const source = new Map([["TikTok","tt_manual"],["YouTube","yt_manual"],["Instagram","ig_manual"]]).get(text);
      if (source) {
        ctx.session.tag = source;
        await Promise.all([recordStart(ctx.from.id, source), askDecade(ctx)]);
      } else {
        await askDecade(ctx);
      }
      return;
    }

    if (ctx.session.step === "decade") {
      const decadeMatch = /^(\d{4})-е$/.exec(text);
      const decade = decadeMatch ? Number(decadeMatch[1]) : NaN;
      const current = new Date().getFullYear();
      const newest = Math.floor(current / 10) * 10;
      const oldest = Math.floor(MIN_YEAR / 10) * 10;
      if (!decadeMatch || decade < oldest || decade > newest || decade % 10 !== 0) {
        await ctx.reply("Выбери десятилетие кнопкой, дорогая.", { reply_markup: decadeKeyboard() });
        return;
      }
      ctx.session.birthDecade = decade;
      await askYear(ctx);
      return;
    }

    if (ctx.session.step === "year") {
      if (text === BACK_DECADE) {
        await ctx.deleteMessage().catch(() => undefined);
        await askDecade(ctx, "pick");
        return;
      }
      const year = Number(text);
      const decade = ctx.session.birthDecade;
      const current = new Date().getFullYear();
      const start = decade == null ? MIN_YEAR : Math.max(decade, MIN_YEAR);
      const end = decade == null ? current : Math.min(decade + 9, current);
      if (decade == null || !/^\d{4}$/.test(text) || year < start || year > end) {
        await ctx.reply("Выбери год кнопкой, дорогая.", {
          reply_markup: decade == null ? decadeKeyboard() : yearKeyboard(decade),
        });
        return;
      }
      ctx.session.birthYear = year;
      await askMonth(ctx);
      return;
    }

    if (ctx.session.step === "month") {
      if (text === BACK_YEAR) {
        await ctx.deleteMessage().catch(() => undefined);
        await askYear(ctx);
        return;
      }
      const monthLabel = text.replace(/^Месяц моего рождения: /, "");
      const month = MONTHS.indexOf(monthLabel as (typeof MONTHS)[number]) + 1;
      if (!ctx.session.birthYear || month < 1) {
        await ctx.reply("Выбери месяц кнопкой, дорогая.", { reply_markup: monthKeyboard() });
        return;
      }
      ctx.session.birthMonth = month;
      await askDay(ctx);
      return;
    }

    if (ctx.session.step === "day") {
      if (text === BACK_MONTH) {
        await ctx.deleteMessage().catch(() => undefined);
        await askMonth(ctx);
        return;
      }
      const day = Number(text);
      const year = ctx.session.birthYear;
      const month = ctx.session.birthMonth;
      if (!year || !month || !/^\d{1,2}$/.test(text) || day < 1 || day > daysInMonth(year, month)) {
        await ctx.reply("Выбери день кнопкой, дорогая.", {
          reply_markup: year && month ? dayKeyboard(year, month) : monthKeyboard(),
        });
        return;
      }
      ctx.session.birthDate = `${year}-${pad(month)}-${pad(day)}`;
      if (ctx.session.birthCity && ctx.session.birthTime !== undefined) {
        await showSummary(ctx);
        return;
      }
      await askTime(ctx);
      return;
    }

    if (ctx.session.step === "time") {
      if (text === TIME_UNKNOWN_TEXT) {
        if (!ctx.session.birthDate) return;
        ctx.session.birthTime = null;
        await afterTime(ctx);
        return;
      }
      const parsed = parseTypedBirthTime(text);
      if (!parsed) {
        await ctx.reply("Не разобрала цифры, дорогая. Напиши в формате ЧЧ:ММ, например 07:04.", {
          reply_markup: timeKeyboard(),
        });
        return;
      }
      ctx.session.birthTime = parsed;
      await afterTime(ctx);
      return;
    }

    if (ctx.session.step === "confirm") {
      if (ctx.session.submitting) return;
      if (text === CONFIRM_FIX) {
        ctx.session.step = "fix";
        await ctx.reply("Что именно нужно поправить?", { reply_markup: fixKeyboard() });
        return;
      }
      if (text !== CONFIRM_YES) {
        await ctx.reply("Нажми «Да, всё верно. Отправляй помощнику на расчёт» или «Исправить ошибку».", {
          reply_markup: summaryKeyboard(),
        });
        return;
      }
      if (!draftReady(ctx.session)) {
        await askDecade(ctx);
        return;
      }
      ctx.session.submitting = true;
      await submit(ctx);
      return;
    }

    if (ctx.session.step === "fix") {
      if (ctx.session.submitting) return;
      if (text === FIX_DATE) {
        await askDecade(ctx, "pick");
        return;
      }
      if (text === FIX_TIME) {
        await askTime(ctx);
        return;
      }
      if (text === FIX_CITY) {
        await askCity(ctx);
        return;
      }
      if (text === FIX_RESET) {
        resetSession(ctx);
        await askDecade(ctx);
        return;
      }
      await ctx.reply("Выбери, что поправить, кнопкой.", { reply_markup: fixKeyboard() });
      return;
    }

    if (ctx.session.step !== "city") {
      await ctx.reply("Здесь нужно нажать кнопку, дорогая.");
      return;
    }

    if (text.length < 2) {
      await ctx.reply("Город слишком короткий. Напиши ближайший крупный город.");
      return;
    }
    ctx.session.birthCity = text;
    await showSummary(ctx);
  });

  return bot;
}
