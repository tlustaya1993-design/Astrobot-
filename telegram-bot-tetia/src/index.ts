import "dotenv/config";
import { createTetiaBot } from "./bot.js";

const token = process.env.BOT_TOKEN?.trim();
if (!token) {
  throw new Error("BOT_TOKEN is required");
}

const bot = createTetiaBot(token);
bot.catch((err) => {
  console.error("tetia bot error", err);
});

await bot.start({
  onStart: (info) => {
    console.log(`tetia bot @${info.username} is listening`);
  },
});
