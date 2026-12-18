import { Bot, InlineKeyboard, session, type Context, type SessionFlavor } from "grammy";
import { requestYearReading } from "./api.js";

type Step = "date" | "time" | "city";

interface SessionData {
  step: Step;
  birthDate?: string;
  birthTime?: string | null;
}

export type BotContext = Context & SessionFlavor<SessionData>;

const TIME_UNKNOWN = "birth_time_unknown";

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
    "Напишите дату рождения в формате ДД.ММ.ГГГГ.",
    "",
    "Вводя дату рождения, вы соглашаетесь с публичной офертой и политикой конфиденциальности:",
    `${origin}/offer`,
    `${origin}/privacy`,
  ].join("\n");
}

function parseDate(raw: string): string | null {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const current = new Date().getFullYear();
  if (year < 1900 || year > current) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function parseTime(raw: string): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function timeKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text("Точное время не знаю", TIME_UNKNOWN);
}

async function askTime(ctx: BotContext): Promise<void> {
  ctx.session.step = "time";
  await ctx.reply(
    "Теперь время рождения, часы и минуты: ЧЧ:ММ.\n\nЕсли точное время неизвестно — нажмите кнопку ниже. Дома тогда будут приблизительными, но разбор года всё равно состоится.",
    { reply_markup: timeKeyboard() },
  );
}

async function askCity(ctx: BotContext): Promise<void> {
  ctx.session.step = "city";
  await ctx.reply("И город рождения. Лучше так, как он указан на карте: «Самара» или «Нижний Новгород».");
}

async function submit(ctx: BotContext, city: string): Promise<void> {
  const birthDate = ctx.session.birthDate;
  if (!birthDate || ctx.session.birthTime === undefined) {
    ctx.session.step = "date";
    await ctx.reply("Давайте сначала с даты. Напишите её как ДД.ММ.ГГГГ.");
    return;
  }
  const from = ctx.from;
  if (!from) return;

  const apiUrl = process.env.ASTROBOT_API_URL?.trim();
  const secret = process.env.BOT_API_SECRET?.trim();
  if (!apiUrl || !secret) {
    await ctx.reply("Связка с AstroBot ещё не настроена. Напишите Тёте, что бот без ключа.");
    return;
  }

  await ctx.reply("Секунду, передаю координаты...");
  let result;
  try {
    result = await requestYearReading({
      apiUrl,
      secret,
      telegramId: from.id,
      username: from.username,
      firstName: from.first_name,
      birthDate,
      birthTime: ctx.session.birthTime,
      birthCity: city,
    });
  } catch {
    await ctx.reply("Связь с знакомым Тёти оборвалась. Напишите город ещё раз через минуту.");
    return;
  }

  if (!result.ok) {
    if (result.code === "CITY_NOT_FOUND") {
      await ctx.reply(
        "Такой населённый пункт на карте не находится. Напишите, пожалуйста, ближайший крупный город — иначе координаты будут гаданием, а не расчётом.",
      );
      return;
    }
    await ctx.reply("Не получилось передать данные. Напишите город ещё раз через минуту.");
    return;
  }

  ctx.session.step = "date";
  ctx.session.birthDate = undefined;
  ctx.session.birthTime = undefined;

  const keyboard = new InlineKeyboard().url("Открыть мой разбор на 2027 год", result.redirectUrl);
  await ctx.reply(
    "Всё, милая. Данные я передала своему педантичному знакомому — он уже разложил твой 2027 год по полочкам, без лишней лирики. И о пяти вопросах сверху я договорилась за свой счёт. Забирай разбор по кнопке.",
    { reply_markup: keyboard },
  );
}

export function createTetiaBot(token: string): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);
  bot.use(session({ initial: (): SessionData => ({ step: "date" }) }));

  bot.command("start", async (ctx) => {
    ctx.session.step = "date";
    ctx.session.birthDate = undefined;
    ctx.session.birthTime = undefined;
    await ctx.reply(startText());
  });

  bot.callbackQuery(TIME_UNKNOWN, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.session.step !== "time") return;
    ctx.session.birthTime = null;
    await askCity(ctx);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return;

    if (ctx.session.step === "date") {
      const birthDate = parseDate(text);
      if (!birthDate) {
        await ctx.reply("Дата не читается. Нужен формат ДД.ММ.ГГГГ, например 14.03.1991.");
        return;
      }
      ctx.session.birthDate = birthDate;
      await askTime(ctx);
      return;
    }

    if (ctx.session.step === "time") {
      const birthTime = parseTime(text);
      if (!birthTime) {
        await ctx.reply("Время жду в виде ЧЧ:ММ, например 07:40. Или нажмите «Точное время не знаю».", {
          reply_markup: timeKeyboard(),
        });
        return;
      }
      ctx.session.birthTime = birthTime;
      await askCity(ctx);
      return;
    }

    if (text.length < 2) {
      await ctx.reply("Город слишком короткий. Напишите ближайший крупный город.");
      return;
    }
    await submit(ctx, text);
  });

  return bot;
}
