// Only use fresh databases on a disposable loopback PostgreSQL service.
// Run migrations in independent processes to bypass the per-process promise cache.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";

const local = process.argv.includes("--local-socket");
const url = name => local
  ? `postgres://localtest@localhost:56433/${name}?host=%2Fworkspace%2Fpgtest`
  : `postgres://postgres@127.0.0.1:55432/${name}`;
const mode = process.argv[2];
if (mode === "upgrade" || mode === "base") {
  assert.match(process.argv[3], /^pr_(empty|previous)_\d+$/);
  process.env.DATABASE_URL = url(process.argv[3]);
  const { pool, runDbMigrations } = await import("@workspace/db");
  const migrate = mode === "base"
    ? (await import("./.ci-base/lib/db/src/migrations.ts")).runDbMigrations
    : runDbMigrations;
  await migrate(pool);
  await pool.end();
} else {
  const admin = new pg.Client({ connectionString: url("postgres") });
  await admin.connect();
  const suffix = Date.now();
  for (const kind of ["empty", "previous"]) {
    const name = `pr_${kind}_${suffix}`;
    await admin.query("CREATE DATABASE " + name);
    process.env.DATABASE_URL = url(name);
    const migrate = async mode => promisify(execFile)(process.execPath,
      ["--import", "tsx", "check-postgres.mjs", mode, name, ...(local ? ["--local-socket"] : [])]);
    const client = new pg.Client({ connectionString: url(name) });
    await client.connect();
    if (kind === "previous") {
      await migrate("base");
      await client.query(`
        INSERT INTO conversations(session_id,title) VALUES ('old','old');
        INSERT INTO messages(conversation_id,role,content) VALUES (1,'assistant','legacy');
        INSERT INTO request_ledger(session_id,type,amount,idempotency_key) VALUES ('old','credit',5,'fixture');
      `);
    }
    await Promise.all([migrate("upgrade"), migrate("upgrade")]);
    await migrate("upgrade");
    const { rows } = await client.query("SELECT indexdef FROM pg_indexes WHERE indexname='messages_pending_idx'");
    assert.equal(rows.length, 1);
    assert.match(rows[0].indexdef, /pending/);
    if (kind === "previous") {
      assert.equal((await client.query("SELECT * FROM messages WHERE content='legacy' AND chat_context IS NULL")).rowCount, 1);
      assert.equal((await client.query("SELECT * FROM request_ledger WHERE idempotency_key='fixture' AND amount=5")).rowCount, 1);
      const { db, usersTable, conversations, pool } = await import("@workspace/db");
      const { requestContext } = await import("./src/lib/chat-context.ts");
      const { commitMessageSend, reconcilePending, RequestConflict } = await import("./src/lib/billing-ledger.ts");
      const sessionId = "synthetic";
      await db.insert(usersTable).values({ sessionId, requestsUsed: 8, requestsBalance: 5 });
      const [chat] = await db.insert(conversations).values({ sessionId, title: "test" }).returning();
      const send = () => commitMessageSend({ sessionId, conversationId: chat.id, content: "test",
        expectedLastId: 0, requestCost: 2, context: requestContext("same", "subject:self", false, [], "natal") });
      const results = await Promise.allSettled([send(), send()]);
      assert.equal(results.filter(r => r.status === "rejected" && r.reason instanceof RequestConflict).length, 1);
      assert.equal((await reconcilePending()).recovered, 0);
      await client.query("UPDATE messages SET created_at=now()-interval '121 seconds' WHERE role='user'");
      const scans = await Promise.all([reconcilePending(), reconcilePending()]);
      assert.equal(scans[0].recovered + scans[1].recovered, 1);
      assert.deepEqual((await client.query("SELECT requests_used,requests_balance FROM users WHERE session_id='synthetic'")).rows,
        [{requests_used:8, requests_balance:5}]);
      assert.deepEqual((await client.query("SELECT type FROM request_ledger WHERE session_id='synthetic' ORDER BY id")).rows,
        [{ type:"charge" },{ type:"refund" }]);
      await pool.end();
    }
    await client.end();
    console.log("Verified", kind);
  }
  await admin.end();
}
