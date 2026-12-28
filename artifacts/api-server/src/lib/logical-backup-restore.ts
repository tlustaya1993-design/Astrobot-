import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { gunzipSync } from "node:zlib";
import type { Pool, PoolClient } from "pg";
import type { LogicalBackupPayload } from "./logical-backup.js";
import { logger } from "./logger.js";
import { sendTelegramAlert } from "./telegram-alert.js";

type BackupStorage = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  label: string;
};

function resolveBackupStorage(): BackupStorage | null {
  const backupEndpoint = process.env.BACKUP_S3_ENDPOINT?.trim();
  const backupBucket = process.env.BACKUP_S3_BUCKET?.trim();
  const backupKey = process.env.BACKUP_S3_ACCESS_KEY_ID?.trim();
  const backupSecret = process.env.BACKUP_S3_SECRET_ACCESS_KEY?.trim();
  const backupRegion = process.env.BACKUP_S3_REGION?.trim() || "auto";
  if (backupEndpoint && backupBucket && backupKey && backupSecret) {
    return {
      endpoint: backupEndpoint,
      bucket: backupBucket,
      region: backupRegion,
      accessKeyId: backupKey,
      secretAccessKey: backupSecret,
      label: "BACKUP_S3",
    };
  }

  const r2Endpoint = process.env.CLOUDFLARE_ENDPOINT?.trim();
  const r2Bucket = process.env.CLOUDFLARE_BUCKET_NAME?.trim();
  const r2Key = process.env.CLOUDFLARE_ACCESS_KEY_ID?.trim();
  const r2Secret = process.env.CLOUDFLARE_SECRET_ACCESS_KEY?.trim();
  if (r2Endpoint && r2Bucket && r2Key && r2Secret) {
    return {
      endpoint: r2Endpoint,
      bucket: r2Bucket,
      region: "auto",
      accessKeyId: r2Key,
      secretAccessKey: r2Secret,
      label: "CLOUDFLARE_R2",
    };
  }
  return null;
}

function storageClient(storage: BackupStorage): S3Client {
  return new S3Client({
    region: storage.region,
    endpoint: storage.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
  });
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body === "string") return Buffer.from(body);
  // AWS SDK v3 may return async iterable / web stream-like
  const maybe = body as { transformToByteArray?: () => Promise<Uint8Array> };
  if (typeof maybe.transformToByteArray === "function") {
    return Buffer.from(await maybe.transformToByteArray());
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function findLatestLogicalBackupKey(): Promise<{
  storage: BackupStorage;
  key: string;
} | null> {
  const storage = resolveBackupStorage();
  if (!storage) return null;
  const client = storageClient(storage);
  const listed = await client.send(
    new ListObjectsV2Command({
      Bucket: storage.bucket,
      Prefix: "backups/astrobot-backup-",
    }),
  );
  const keys = (listed.Contents || [])
    .map((o) => o.Key)
    .filter((k): k is string => typeof k === "string" && k.endsWith(".json.gz"))
    .sort();
  const key = keys[keys.length - 1];
  if (!key) return null;
  return { storage, key };
}

export async function downloadLogicalBackup(
  storage: BackupStorage,
  key: string,
): Promise<LogicalBackupPayload> {
  const res = await storageClient(storage).send(
    new GetObjectCommand({ Bucket: storage.bucket, Key: key }),
  );
  const buf = await streamToBuffer(res.Body);
  const json = gunzipSync(buf).toString("utf8");
  const payload = JSON.parse(json) as LogicalBackupPayload;
  if (payload.format !== "astrobot-logical-v1") {
    throw new Error(`Unsupported backup format: ${payload.format}`);
  }
  return payload;
}

export async function restorePayload(client: PoolClient, backup: LogicalBackupPayload) {
  const contactIdMap = new Map<number, number>();
  const conversationIdMap = new Map<number, number>();
  const ticketIdMap = new Map<number, number>();

  for (const row of (backup.tables.users || []) as Array<Record<string, unknown>>) {
    await client.query(
      `INSERT INTO users (
          session_id, email, password_hash, name, birth_date, birth_time, birth_time_unknown,
          birth_place, birth_lat, birth_lng, avatar_json, gender, language, onboarding_done,
          tone_preferred_depth, tone_preferred_style, tone_emotional_sensitivity, tone_familiarity_level,
          requests_balance, requests_used, is_test,
          consent_accepted_at, consent_version, consent_ip, consent_user_agent,
          created_at, updated_at,
          telegram_id, telegram_username, source, skip_intro_popups, intro_conversation_id,
          free_requests_limit
        ) VALUES (
          $1,$2,$3,$4,$5,$6,COALESCE($7,false),
          $8,$9,$10,$11,$12,COALESCE($13,'ru'),COALESCE($14,false),
          $15,$16,$17,$18,
          COALESCE($19,0),COALESCE($20,0),COALESCE($21,false),
          $22,$23,$24,$25,
          COALESCE($26,NOW()),COALESCE($27,NOW()),
          $28,$29,$30,COALESCE($31,false),$32,$33
        )
        ON CONFLICT (session_id) DO UPDATE SET
          email = COALESCE(EXCLUDED.email, users.email),
          password_hash = COALESCE(EXCLUDED.password_hash, users.password_hash),
          name = COALESCE(EXCLUDED.name, users.name),
          birth_date = COALESCE(EXCLUDED.birth_date, users.birth_date),
          birth_time = COALESCE(EXCLUDED.birth_time, users.birth_time),
          birth_time_unknown = EXCLUDED.birth_time_unknown,
          birth_place = COALESCE(EXCLUDED.birth_place, users.birth_place),
          birth_lat = COALESCE(EXCLUDED.birth_lat, users.birth_lat),
          birth_lng = COALESCE(EXCLUDED.birth_lng, users.birth_lng),
          avatar_json = COALESCE(EXCLUDED.avatar_json, users.avatar_json),
          gender = COALESCE(EXCLUDED.gender, users.gender),
          language = COALESCE(EXCLUDED.language, users.language),
          onboarding_done = users.onboarding_done OR EXCLUDED.onboarding_done,
          tone_preferred_depth = COALESCE(EXCLUDED.tone_preferred_depth, users.tone_preferred_depth),
          tone_preferred_style = COALESCE(EXCLUDED.tone_preferred_style, users.tone_preferred_style),
          tone_emotional_sensitivity = COALESCE(EXCLUDED.tone_emotional_sensitivity, users.tone_emotional_sensitivity),
          tone_familiarity_level = COALESCE(EXCLUDED.tone_familiarity_level, users.tone_familiarity_level),
          requests_balance = GREATEST(users.requests_balance, EXCLUDED.requests_balance),
          requests_used = GREATEST(users.requests_used, EXCLUDED.requests_used),
          is_test = users.is_test OR EXCLUDED.is_test,
          consent_accepted_at = COALESCE(users.consent_accepted_at, EXCLUDED.consent_accepted_at),
          consent_version = COALESCE(users.consent_version, EXCLUDED.consent_version),
          consent_ip = COALESCE(users.consent_ip, EXCLUDED.consent_ip),
          consent_user_agent = COALESCE(users.consent_user_agent, EXCLUDED.consent_user_agent),
          telegram_id = COALESCE(users.telegram_id, EXCLUDED.telegram_id),
          telegram_username = COALESCE(users.telegram_username, EXCLUDED.telegram_username),
          source = COALESCE(users.source, EXCLUDED.source),
          skip_intro_popups = users.skip_intro_popups OR EXCLUDED.skip_intro_popups,
          intro_conversation_id = COALESCE(users.intro_conversation_id, EXCLUDED.intro_conversation_id),
          updated_at = NOW()`,
      [
        row.session_id,
        row.email,
        row.password_hash,
        row.name,
        row.birth_date,
        row.birth_time,
        row.birth_time_unknown,
        row.birth_place,
        row.birth_lat,
        row.birth_lng,
        row.avatar_json,
        row.gender,
        row.language,
        row.onboarding_done,
        row.tone_preferred_depth,
        row.tone_preferred_style,
        row.tone_emotional_sensitivity,
        row.tone_familiarity_level,
        row.requests_balance,
        row.requests_used,
        row.is_test,
        row.consent_accepted_at,
        row.consent_version,
        row.consent_ip,
        row.consent_user_agent,
        row.created_at,
        row.updated_at,
        row.telegram_id,
        row.telegram_username,
        row.source,
        row.skip_intro_popups,
        row.intro_conversation_id,
        row.free_requests_limit ?? null, // Old backups predate web quotas; conflicts keep the live quota.
      ],
    );
  }

  for (const row of (backup.tables.contacts || []) as Array<Record<string, unknown>>) {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO contacts (
          session_id, name, relation, birth_date, birth_time, birth_place, birth_lat, birth_lng,
          avatar_json, avatar_hair_style, avatar_hair_color, avatar_robe_color, avatar_eye_color,
          created_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,
          $9,$10,$11,$12,$13,
          COALESCE($14,NOW())
        ) RETURNING id`,
      [
        row.session_id,
        row.name,
        row.relation,
        row.birth_date,
        row.birth_time,
        row.birth_place,
        row.birth_lat,
        row.birth_lng,
        row.avatar_json,
        row.avatar_hair_style ?? "medium",
        row.avatar_hair_color ?? "#1c1c2e",
        row.avatar_robe_color ?? "#3730A3",
        row.avatar_eye_color ?? "#3B82F6",
        row.created_at,
      ],
    );
    contactIdMap.set(Number(row.id), inserted.rows[0]!.id);
  }

  for (const row of (backup.tables.conversations || []) as Array<Record<string, unknown>>) {
    const mappedContact =
      row.contact_id == null ? null : (contactIdMap.get(Number(row.contact_id)) ?? null);
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO conversations (
          session_id, title, contact_id, contact_extended_mode, used_signals_json, last_hook_topic, created_at
        ) VALUES ($1,$2,$3,COALESCE($4,false),$5,$6,COALESCE($7,NOW()))
        RETURNING id`,
      [
        row.session_id,
        row.title,
        mappedContact,
        row.contact_extended_mode,
        row.used_signals_json,
        row.last_hook_topic,
        row.created_at,
      ],
    );
    conversationIdMap.set(Number(row.id), inserted.rows[0]!.id);
  }

  for (const row of (backup.tables.messages || []) as Array<Record<string, unknown>>) {
    const convId = conversationIdMap.get(Number(row.conversation_id));
    if (!convId) continue;
    const remapSubject = (value: unknown) => {
      if (typeof value !== "string" || !value.startsWith("subject:contact:")) return value;
      const mapped = contactIdMap.get(Number(value.slice("subject:contact:".length)));
      return mapped ? `subject:contact:${mapped}` : "subject:unavailable";
    };
    const context = row.chat_context as Record<string, unknown> | undefined;
    const restored = context && {
      ...context, subject: remapSubject(context.subject),
      // A stream from another process cannot resume after restore.
      status: context.status === "pending" ? "failed" : context.status,
    };
    await client.query(
      `INSERT INTO messages (conversation_id, role, content, message_type, created_at, chat_context)
       VALUES ($1,$2,$3,COALESCE($4,'chat'),COALESCE($5,NOW()),$6::jsonb)`,
      [convId, row.role, row.content, remapSubject(row.message_type), row.created_at,
        restored ? JSON.stringify(restored) : null],
    );
  }

  for (const row of (backup.tables.user_memories || []) as Array<Record<string, unknown>>) {
    await client.query(
      `INSERT INTO user_memories (session_id, content, created_at, updated_at)
       VALUES ($1,$2,COALESCE($3,NOW()),COALESCE($4,NOW()))`,
      [row.session_id, row.content, row.created_at, row.updated_at],
    );
  }

  for (const row of (backup.tables.payments || []) as Array<Record<string, unknown>>) {
    await client.query(
      `INSERT INTO payments (
          session_id, provider, provider_payment_id, app_payment_id, package_code, credits_granted,
          amount_rub, currency, status, description, metadata_json, credits_applied_at, refunded_at,
          provider_refund_id, webhook_verified, metadata, created_at, updated_at
        ) VALUES (
          $1,COALESCE($2,'yookassa'),$3,$4,$5,$6,
          $7,COALESCE($8,'RUB'),$9,$10,$11,$12,$13,
          $14,COALESCE($15,false),$16,COALESCE($17,NOW()),COALESCE($18,NOW())
        )
        ON CONFLICT (provider_payment_id) DO NOTHING`,
      [
        row.session_id,
        row.provider,
        row.provider_payment_id,
        row.app_payment_id,
        row.package_code,
        row.credits_granted,
        row.amount_rub,
        row.currency,
        row.status,
        row.description,
        row.metadata_json,
        row.credits_applied_at,
        row.refunded_at,
        row.provider_refund_id,
        row.webhook_verified,
        row.metadata,
        row.created_at,
        row.updated_at,
      ],
    );
  }

  for (const row of (backup.tables.request_ledger || []) as Array<Record<string, unknown>>) {
    await client.query(
      `INSERT INTO request_ledger (
          session_id, user_id, type, amount, idempotency_key, ref_type, ref_id, metadata, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,NOW()))
        ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        row.session_id,
        row.user_id,
        row.type,
        row.amount,
        row.idempotency_key,
        row.ref_type,
        row.ref_id,
        row.metadata,
        row.created_at,
      ],
    );
  }

  for (const row of (backup.tables.support_tickets || []) as Array<Record<string, unknown>>) {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO support_tickets (
          public_id, session_id, conversation_id, status, description, expected_behavior, screenshot_url,
          n8n_ticket_id, n8n_public_id, bridge_open, intake_delivered_at, intake_attempts,
          intake_next_retry_at, intake_last_error, created_at, updated_at
        ) VALUES (
          COALESCE($1::uuid, md5(random()::text || clock_timestamp()::text)::uuid), $2, $3, COALESCE($4,'open'), $5, $6, $7,
          $8, $9, COALESCE($10,false), $11, COALESCE($12,0),
          $13, $14, COALESCE($15,NOW()), COALESCE($16,NOW())
        ) RETURNING id`,
      [
        row.public_id,
        row.session_id,
        row.conversation_id,
        row.status,
        row.description,
        row.expected_behavior,
        row.screenshot_url,
        row.n8n_ticket_id,
        row.n8n_public_id,
        row.bridge_open,
        row.intake_delivered_at,
        row.intake_attempts,
        row.intake_next_retry_at,
        row.intake_last_error,
        row.created_at,
        row.updated_at,
      ],
    );
    ticketIdMap.set(Number(row.id), inserted.rows[0]!.id);
  }

  for (const row of (backup.tables.support_messages || []) as Array<Record<string, unknown>>) {
    const ticketId = ticketIdMap.get(Number(row.ticket_id));
    if (!ticketId) continue;
    await client.query(
      `INSERT INTO support_messages (ticket_id, role, content, source, created_at)
       VALUES ($1,$2,$3,COALESCE($4,'app'),COALESCE($5,NOW()))`,
      [ticketId, row.role, row.content, row.source, row.created_at],
    );
  }

  return {
    users: (backup.tables.users || []).length,
    contacts: contactIdMap.size,
    conversations: conversationIdMap.size,
    messages: (backup.tables.messages || []).length,
    memories: (backup.tables.user_memories || []).length,
    payments: (backup.tables.payments || []).length,
    requestLedger: (backup.tables.request_ledger || []).length,
    supportTickets: ticketIdMap.size,
    supportMessages: (backup.tables.support_messages || []).length,
  };
}

export async function restoreLatestLogicalBackup(pool: Pool): Promise<{
  ok: boolean;
  key?: string;
  counts?: Record<string, number>;
  error?: string;
}> {
  try {
    const latest = await findLatestLogicalBackupKey();
    if (!latest) {
      return { ok: false, error: "No logical backups found in object storage" };
    }
    const payload = await downloadLogicalBackup(latest.storage, latest.key);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const counts = await restorePayload(client, payload);
      await client.query("COMMIT");
      logger.info({ key: latest.key, counts }, "Logical backup restored from object storage");
      if (process.env.NODE_ENV === "production") {
        void sendTelegramAlert(
          "Бэкап БД восстановлен",
          `Источник: ${latest.key}\n${Object.entries(counts)
            .map(([k, v]) => `${k}=${v}`)
            .join(", ")}`,
          { endpoint: "logical-restore", extra: latest.key },
        );
      }
      return { ok: true, key: latest.key, counts };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Logical backup restore failed");
    if (process.env.NODE_ENV === "production") {
      void sendTelegramAlert("Restore БД НЕ удался", message.slice(0, 800), {
        endpoint: "logical-restore",
        extra: "RESTORE_FAILED",
      });
    }
    return { ok: false, error: message };
  }
}

export function autoRestoreEnabled(): boolean {
  const raw = process.env.LOGICAL_BACKUP_AUTO_RESTORE?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return false;
  // Default ON in production: protect against empty DB after volume migrate / wipe.
  if (process.env.NODE_ENV === "production") return true;
  return raw === "1" || raw === "true" || raw === "on";
}
