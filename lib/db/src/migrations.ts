import type { Pool } from "pg";
import { ensureBootstrapSchema, listPublicTables } from "./bootstrap-schema.js";

let migrationsReady: Promise<void> | null = null;

async function applySchemaPatches(pool: Pick<Pool, "query">): Promise<void> {
  // Legacy DBs: tables created by older drizzle-kit push may miss newer columns.
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS name text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_time text`);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS birth_time_unknown boolean NOT NULL DEFAULT false
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_place text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_lat double precision`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_lng double precision`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_json text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS gender text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS language text DEFAULT 'ru'`);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS onboarding_done boolean NOT NULL DEFAULT false
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS tone_preferred_depth text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS tone_preferred_style text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS tone_emotional_sensitivity text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS tone_familiarity_level text`);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS requests_balance integer NOT NULL DEFAULT 0
  `);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS requests_used integer NOT NULL DEFAULT 0
  `);
  // No SQL default/backfill: every pre-existing profile keeps its legacy quota.
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS free_requests_limit integer CHECK (free_requests_limit >= 0)
  `);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_accepted_at timestamptz`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_version text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_ip text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_user_agent text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_id text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_username text`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS source text`);
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS skip_intro_popups boolean NOT NULL DEFAULT false
  `);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS intro_conversation_id integer`);
  await pool.query(`CREATE TABLE IF NOT EXISTS tetia_visits (
    visitor text PRIMARY KEY,
    tag text NOT NULL,
    started_at timestamptz NOT NULL DEFAULT now(),
    conversation_id integer UNIQUE,
    issued_at timestamptz,
    opened_at timestamptz
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS tetia_visits_started ON tetia_visits(started_at)`);
  // Early Tetia signups inherited the legacy quota. Only change their initial reading.
  const tetia = await pool.query(`
    WITH corrected AS (
      UPDATE users SET free_requests_limit = 3
      WHERE source = 'tetia' AND free_requests_limit IS NULL
        AND intro_conversation_id IS NOT NULL
      RETURNING intro_conversation_id
    ), notes AS (
      UPDATE messages m
      SET content = regexp_replace(m.content, '(?<![0-9])5[[:space:]]+бесплатных[[:space:]]+запросов', '3 бесплатных запроса', 'g')
      FROM corrected c
      WHERE m.id = (SELECT id FROM messages WHERE conversation_id = c.intro_conversation_id ORDER BY id LIMIT 1)
        AND m.role = 'assistant'
        AND m.content ~ '5[[:space:]]+бесплатных[[:space:]]+запросов'
      RETURNING m.id
    )
    SELECT (SELECT count(*) FROM corrected) AS profiles, count(*) AS notes FROM notes
  `);
  console.info("[db] Tetia quota correction", JSON.stringify(tetia.rows[0]));
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id_uidx ON users (telegram_id)
  `);

  await pool.query(`
    ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS avatar_hair_style text DEFAULT 'medium'
  `);
  await pool.query(`
    ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS avatar_hair_color text DEFAULT '#1c1c2e'
  `);
  await pool.query(`
    ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS avatar_robe_color text DEFAULT '#3730A3'
  `);
  await pool.query(`
    ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS avatar_eye_color text DEFAULT '#3B82F6'
  `);
  await pool.query(`
    ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS contact_extended_mode boolean NOT NULL DEFAULT false
  `);
  await pool.query(`
    ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS used_signals_json text
  `);
  await pool.query(`
    ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS last_hook_topic text
  `);
  await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS chat_context jsonb");
  await pool.query(`CREATE INDEX IF NOT EXISTS messages_pending_idx ON messages (id)
    WHERE role = 'user' AND chat_context->>'status' = 'pending'`);
  await pool.query(`
    ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS message_type text DEFAULT 'chat'
  `);

  await pool.query(`
    ALTER TABLE payments
    ADD COLUMN IF NOT EXISTS webhook_verified boolean NOT NULL DEFAULT false
  `);
  await pool.query(`ALTER TABLE payments ADD COLUMN IF NOT EXISTS metadata jsonb`);

  await pool.query(`CREATE TABLE IF NOT EXISTS request_ledger (
    id serial PRIMARY KEY,
    session_id text NOT NULL,
    user_id integer,
    type text NOT NULL,
    amount integer NOT NULL,
    idempotency_key text NOT NULL UNIQUE,
    ref_type text,
    ref_id text,
    metadata jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
    ON messages (conversation_id, created_at)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_conversations_session_created
    ON conversations (session_id, created_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_payments_session_created
    ON payments (session_id, created_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_request_ledger_session_created
    ON request_ledger (session_id, created_at DESC)
  `);

  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE users ADD CONSTRAINT users_requests_balance_nonneg CHECK (requests_balance >= 0);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$
  `);
  await pool.query(`
    DO $$ BEGIN
      ALTER TABLE users ADD CONSTRAINT users_requests_used_nonneg CHECK (requests_used >= 0);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$
  `);

  await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

  await pool.query(`CREATE TABLE IF NOT EXISTS support_tickets (
    id serial PRIMARY KEY,
    public_id uuid NOT NULL DEFAULT gen_random_uuid(),
    session_id text NOT NULL,
    conversation_id integer,
    status text NOT NULL DEFAULT 'open',
    description text NOT NULL,
    expected_behavior text,
    screenshot_url text,
    n8n_ticket_id integer,
    n8n_public_id text,
    bridge_open boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS support_tickets_public_id_uidx ON support_tickets (public_id)`,
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS support_tickets_session_id_idx ON support_tickets (session_id)`,
  );

  await pool.query(`CREATE TABLE IF NOT EXISTS support_messages (
    id serial PRIMARY KEY,
    ticket_id integer NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    role text NOT NULL,
    content text NOT NULL,
    source text NOT NULL DEFAULT 'app',
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(
    `CREATE INDEX IF NOT EXISTS support_messages_ticket_id_idx ON support_messages (ticket_id)`,
  );

  // Durable intake retry queue (survives Railway restarts).
  await pool.query(
    `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS intake_delivered_at timestamptz`,
  );
  await pool.query(
    `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS intake_attempts integer NOT NULL DEFAULT 0`,
  );
  await pool.query(
    `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS intake_next_retry_at timestamptz`,
  );
  await pool.query(
    `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS intake_last_error text`,
  );
  await pool.query(
    `CREATE INDEX IF NOT EXISTS support_tickets_intake_retry_idx
     ON support_tickets (intake_next_retry_at)
     WHERE intake_delivered_at IS NULL AND intake_next_retry_at IS NOT NULL`,
  );

  await pool.query(`CREATE TABLE IF NOT EXISTS openrouter_balance_alerts (
    threshold_usd integer PRIMARY KEY,
    remaining_usd numeric NOT NULL,
    notified_at timestamptz NOT NULL DEFAULT now()
  )`);
}

async function migrateSchema(pool: Pick<Pool, "query">): Promise<void> {
  const before = await listPublicTables(pool);
  const hadUsers = before.includes("users");

  await ensureBootstrapSchema(pool);

  const afterBootstrap = await listPublicTables(pool);
  if (!hadUsers && afterBootstrap.includes("users")) {
    console.info(
      "[db] Bootstrap schema created on empty database",
      JSON.stringify({ tables: afterBootstrap }),
    );
  }

  await applySchemaPatches(pool);
}

export async function runDbMigrations(pool: Pool): Promise<void> {
  if (!migrationsReady) {
    migrationsReady = (async () => {
      // Embedded test databases have one connection and no pool checkout.
      if (typeof pool.connect !== "function") return migrateSchema(pool);
      // Pin the entire run to one session. Destroying this one-off connection
      // releases the advisory lock even when a DDL statement fails. No long
      // transaction holding table locks throughout the whole bootstrap.
      const client = await pool.connect();
      try {
        await client.query("SET lock_timeout = '20s'");
        await client.query("SELECT pg_advisory_lock(hashtextextended('astrobot.schema', 0))");
        await migrateSchema(client);
      } finally {
        client.release(true);
      }
    })().catch((error) => {
      migrationsReady = null;
      throw error;
    });
  }

  await migrationsReady;
}

export { ensureBootstrapSchema, listPublicTables } from "./bootstrap-schema.js";
