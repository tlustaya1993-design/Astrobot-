import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Pool } from "pg";
import { pool } from "@workspace/db";
import { createLogicalBackupPayload, gzipLogicalBackup } from "./logical-backup.js";
import { describeR2Config, isR2Configured } from "./r2-upload.js";
import { logger } from "./logger.js";
import { sendTelegramAlert } from "./telegram-alert.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 45_000;

let started = false;
let running = false;
let lastSuccessAt: string | null = null;
let lastErrorAt: string | null = null;
let lastErrorMessage: string | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

type BackupStorage = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  label: string;
};

function backupsEnabled(): boolean {
  const raw = process.env.LOGICAL_BACKUP_ENABLED?.trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return false;
  // Default on in production when object storage is configured.
  if (process.env.NODE_ENV === "production") return true;
  return raw === "1" || raw === "true" || raw === "on";
}

function intervalMs(): number {
  const n = Number.parseInt(process.env.LOGICAL_BACKUP_INTERVAL_MS ?? "", 10);
  if (Number.isFinite(n) && n >= 60 * 60 * 1000) return n;
  return DAY_MS;
}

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

  if (isR2Configured()) {
    return {
      endpoint: process.env.CLOUDFLARE_ENDPOINT!.trim(),
      bucket: process.env.CLOUDFLARE_BUCKET_NAME!.trim(),
      region: "auto",
      accessKeyId: process.env.CLOUDFLARE_ACCESS_KEY_ID!.trim(),
      secretAccessKey: process.env.CLOUDFLARE_SECRET_ACCESS_KEY!.trim(),
      label: "CLOUDFLARE_R2",
    };
  }

  return null;
}

function describeBackupStorage(): string {
  const s = resolveBackupStorage();
  if (!s) {
    const backupBits = [
      process.env.BACKUP_S3_ENDPOINT?.trim() ? "BACKUP_S3_ENDPOINT=set" : "BACKUP_S3_ENDPOINT=MISSING",
      process.env.BACKUP_S3_BUCKET?.trim() ? "BACKUP_S3_BUCKET=set" : "BACKUP_S3_BUCKET=MISSING",
      process.env.BACKUP_S3_ACCESS_KEY_ID?.trim() ? "BACKUP_S3_ACCESS_KEY_ID=set" : "BACKUP_S3_ACCESS_KEY_ID=MISSING",
      process.env.BACKUP_S3_SECRET_ACCESS_KEY?.trim()
        ? "BACKUP_S3_SECRET_ACCESS_KEY=set"
        : "BACKUP_S3_SECRET_ACCESS_KEY=MISSING",
    ].join(", ");
    return `${backupBits}; R2(${describeR2Config()})`;
  }
  return `${s.label}: endpoint=set, bucket=set, region=${s.region}`;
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

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export function getLogicalBackupSchedulerStatus() {
  const storage = resolveBackupStorage();
  return {
    started,
    enabled: backupsEnabled(),
    storageConfigured: Boolean(storage),
    storageLabel: storage?.label ?? null,
    storageDiag: describeBackupStorage(),
    r2Configured: isR2Configured(),
    intervalMs: intervalMs(),
    lastSuccessAt,
    lastErrorAt,
    lastErrorMessage,
    running,
  };
}

export async function runLogicalBackupOnce(db: Pool | null = pool): Promise<{
  ok: boolean;
  key?: string;
  bytes?: number;
  counts?: Record<string, number>;
  error?: string;
}> {
  if (!db) return { ok: false, error: "Database not configured" };
  const storage = resolveBackupStorage();
  if (!storage) {
    return { ok: false, error: `Object storage not configured (${describeBackupStorage()})` };
  }
  if (running) {
    return { ok: false, error: "backup already running" };
  }

  running = true;
  try {
    const payload = await createLogicalBackupPayload(db);
    const body = gzipLogicalBackup(payload);
    const key = `backups/astrobot-backup-${stamp()}.json.gz`;

    await storageClient(storage).send(
      new PutObjectCommand({
        Bucket: storage.bucket,
        Key: key,
        Body: body,
        ContentType: "application/gzip",
        Metadata: {
          format: payload.format,
          createdAt: payload.createdAt,
        },
      }),
    );

    lastSuccessAt = new Date().toISOString();
    lastErrorAt = null;
    lastErrorMessage = null;

    logger.info(
      { key, bytes: body.byteLength, counts: payload.counts, storage: storage.label },
      "Logical DB backup uploaded to object storage",
    );

    if (process.env.NODE_ENV === "production") {
      const summary = Object.entries(payload.counts)
        .map(([table, n]) => `${table}=${n}`)
        .join(", ");
      void sendTelegramAlert(
        "Бэкап БД готов",
        `Хранилище: ${storage.label}\nФайл: ${key}\nРазмер: ${body.byteLength} байт\n${summary}`,
        { endpoint: "logical-backup", extra: key },
      );
    }

    return { ok: true, key, bytes: body.byteLength, counts: payload.counts };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastErrorAt = new Date().toISOString();
    lastErrorMessage = message;
    logger.error({ err }, "Logical DB backup failed");
    if (process.env.NODE_ENV === "production") {
      void sendTelegramAlert(
        "Бэкап БД НЕ удался",
        message.slice(0, 800),
        { endpoint: "logical-backup", extra: "BACKUP_FAILED" },
      );
    }
    return { ok: false, error: message };
  } finally {
    running = false;
  }
}

/**
 * Starts a daily offsite logical backup to S3-compatible storage (Railway bucket or R2).
 * Safe to call once; no-ops if disabled or storage missing.
 */
export function startLogicalBackupScheduler(): void {
  if (started) return;
  started = true;

  if (!backupsEnabled()) {
    logger.info("Logical backup scheduler disabled");
    return;
  }
  const storage = resolveBackupStorage();
  if (!storage) {
    logger.warn(
      { storage: describeBackupStorage() },
      "Logical backup scheduler skipped: object storage not configured",
    );
    return;
  }

  const every = intervalMs();
  logger.info({ everyMs: every, storage: storage.label }, "Logical backup scheduler started");

  // First run shortly after boot so a fresh deploy creates a backup today.
  setTimeout(() => {
    void runLogicalBackupOnce();
  }, STARTUP_DELAY_MS);

  timer = setInterval(() => {
    void runLogicalBackupOnce();
  }, every);
  if (typeof timer === "object" && "unref" in timer) {
    timer.unref?.();
  }
}
