// Start from the repository root. Never inherit payment, backup, bot or proxy credentials.
import { spawn } from "node:child_process";

const url = URL.parse(process.env.STAGING_DATABASE_URL ?? "");
const local = url && ["127.0.0.1", "localhost"].includes(url.hostname);
if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
    (!local && url.hostname !== "pg-staging.railway.internal") ||
    url.pathname !== "/astrobot_staging" || url.search || url.hash) {
  throw new Error("Expected a dedicated astrobot_staging database on loopback or pg-staging.railway.internal");
}
const jwt = process.env.STAGING_JWT_SECRET;
if (!jwt || jwt.length < 32) throw new Error("Set a unique STAGING_JWT_SECRET (32+ characters)");
const env = {
  PATH: process.env.PATH, NODE_ENV: "production", ASTROBOT_STAGING: "1",
  HOST: local ? "127.0.0.1" : "0.0.0.0", PORT: process.env.PORT ?? "8080",
  DATABASE_URL: url.href, JWT_SECRET: jwt,
  UNLIMITED_REQUEST_EMAILS: "unlimited@example.invalid",
};
const providers = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"];
const selected = providers.filter(k => process.env["STAGING_" + k]);
if (selected.length > 1) throw new Error("Test one provider at a time");
for (const k of [...selected, "ANTHROPIC_CHAT_MODEL", "OPENAI_CHAT_MODEL"]) {
  const value = process.env["STAGING_" + k];
  if (value) env[k] = value;
}
const child = spawn(process.execPath, ["artifacts/api-server/dist/index.cjs"], { env, stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.on("exit", code => { process.exitCode = code ?? 1; });
