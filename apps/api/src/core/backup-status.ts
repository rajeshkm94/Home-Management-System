import { statfs, readFile } from 'node:fs/promises';
import path from 'node:path';
import { and, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { notifications, users } from './db/schema.js';
import type { JobQueue } from './jobs.js';
import type { NotifierRegistry } from './notifiers.js';

/**
 * Backup status + system alerts.
 * The `backup` sidecar (deploy/backup) writes a JSON status file to a shared volume after every backup and
 * restore-test. This file reads it for /health and, every 10 minutes, alerts admins (ntfy/email) when a backup
 * or restore-test failed, when backups go stale, or when free disk space is low. One alert per issue per day,
 * de-duplicated through the core notifications table (kind "system.alert"), so it survives restarts.
 */

export interface BackupSettings {
  /** Path of the sidecar's status file; unset = backups not configured (dev/test). */
  statusFile?: string;
  staleHours: number;
  diskAlertGb: number;
}

export function backupSettings(env: NodeJS.ProcessEnv = process.env): BackupSettings {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return {
    statusFile: env.HOMEHUB_BACKUP_STATUS_FILE || undefined,
    staleHours: num(env.HOMEHUB_BACKUP_STALE_HOURS, 36),
    diskAlertGb: num(env.HOMEHUB_DISK_ALERT_GB, 10),
  };
}

/** Shape written by deploy/backup/lib.sh + backup.sh + restore.sh (only the fields we read). */
export interface BackupStatusFile {
  createdAt?: string;
  lastRun?: { at: string; ok: boolean; step?: string } | null;
  lastSuccess?: { at: string; snapshotId?: string; sizeBytes?: number; repoBytes?: number; snapshots?: number } | null;
  lastFailure?: { at: string; error?: string } | null;
  restoreTest?: { at: string; result: 'PASS' | 'FAIL'; snapshotId?: string; error?: string; problems?: string[] } | null;
  repoFreeGb?: number | null;
}

export const backupHealthSchema = z.object({
  status: z.enum(['ok', 'stale', 'failed', 'unknown', 'disabled']),
  reason: z.string().nullable(),
  lastSuccess: z.string().nullable(),
  lastFailure: z.string().nullable(),
  snapshotId: z.string().nullable(),
  sizeBytes: z.number().nullable(),
  repoFreeGb: z.number().nullable(),
  restoreTest: z.object({ at: z.string(), result: z.string() }).nullable(),
});
export type BackupHealth = z.infer<typeof backupHealthSchema>;

const processStartedAt = Date.now();
const HOUR = 3600_000;

/** Pure: turn the status file (or its absence) into ok / stale / failed / unknown / disabled. */
export function evaluateBackup(
  file: BackupStatusFile | null,
  o: { configured: boolean; staleHours: number; now?: Date; startedAt?: number },
): BackupHealth {
  const now = (o.now ?? new Date()).getTime();
  const base: BackupHealth = {
    status: 'ok', reason: null, lastSuccess: file?.lastSuccess?.at ?? null, lastFailure: file?.lastFailure?.at ?? null,
    snapshotId: file?.lastSuccess?.snapshotId ?? null, sizeBytes: file?.lastSuccess?.sizeBytes ?? null,
    repoFreeGb: typeof file?.repoFreeGb === 'number' ? file.repoFreeGb : null,
    restoreTest: file?.restoreTest ? { at: file.restoreTest.at, result: file.restoreTest.result } : null,
  };
  if (!o.configured) return { ...base, status: 'disabled', reason: 'HOMEHUB_BACKUP_STATUS_FILE not set' };
  if (!file) {
    // No status yet: allow a grace period after start-up before calling it stale.
    const stale = now - (o.startedAt ?? processStartedAt) > o.staleHours * HOUR;
    return { ...base, status: stale ? 'stale' : 'unknown', reason: 'no backup status file (is the backup service running?)' };
  }
  if (file.lastRun && file.lastRun.ok === false) {
    return { ...base, status: 'failed', reason: file.lastFailure?.error ?? `last backup failed${file.lastRun.step ? ` at ${file.lastRun.step}` : ''}` };
  }
  if (file.restoreTest?.result === 'FAIL') {
    return { ...base, status: 'failed', reason: `restore-test failed: ${file.restoreTest.error ?? file.restoreTest.problems?.[0] ?? 'see backup logs'}` };
  }
  const ref = Date.parse(file.lastSuccess?.at ?? file.createdAt ?? '');
  if (!Number.isFinite(ref) || now - ref > o.staleHours * HOUR) {
    return { ...base, status: 'stale', reason: `no successful backup in ${o.staleHours} h` };
  }
  return base;
}

async function readStatusFile(p: string): Promise<BackupStatusFile | null> {
  try { return JSON.parse(await readFile(p, 'utf8')) as BackupStatusFile; } catch { return null; }
}

export async function readBackupHealth(s: BackupSettings = backupSettings(), now = new Date()): Promise<BackupHealth> {
  const file = s.statusFile ? await readStatusFile(s.statusFile) : null;
  return evaluateBackup(file, { configured: !!s.statusFile, staleHours: s.staleHours, now });
}

export async function freeGb(dir: string): Promise<number | null> {
  try { const s = await statfs(dir); return Math.round((s.bavail * s.bsize) / 1e8) / 10; } catch { return null; }
}

/** Free space where uploads live: <dataDir>/files (in Docker a bind mount; <dataDir> itself is the container layer). */
export async function dataFreeGb(dataDir: string): Promise<number | null> {
  return (await freeGb(path.join(dataDir, 'files'))) ?? freeGb(dataDir);
}

export interface Alert { key: string; title: string; body: string }

/** Which alerts are due right now (before de-duplication). */
export async function collectAlerts(dataDir: string, s: BackupSettings = backupSettings(), now = new Date()): Promise<Alert[]> {
  const out: Alert[] = [];
  const file = s.statusFile ? await readStatusFile(s.statusFile) : null;
  const h = evaluateBackup(file, { configured: !!s.statusFile, staleHours: s.staleHours, now });
  if (h.status === 'failed' && file?.lastRun?.ok === false) {
    out.push({ key: `backup-failed:${file.lastFailure?.at ?? file.lastRun.at}`, title: 'HomeHub backup FAILED', body: `${h.reason}. Check: docker compose logs backup` });
  }
  if (file?.restoreTest?.result === 'FAIL') {
    out.push({ key: `restore-test-failed:${file.restoreTest.at}`, title: 'HomeHub restore-test FAILED',
      body: `Restore-test of snapshot ${file.restoreTest.snapshotId ?? '?'} failed: ${file.restoreTest.error ?? file.restoreTest.problems?.join('; ') ?? 'see logs'}` });
  }
  // Stale is checked on its own, so a failed restore-test does not hide it (a failed backup run already alerts).
  const st = h.status === 'stale' ? h : file ? evaluateBackup({ ...file, restoreTest: null }, { configured: true, staleHours: s.staleHours, now }) : h;
  if (st.status === 'stale') {
    out.push({ key: 'backup-stale', title: 'HomeHub backup is stale', body: `${st.reason}. Last success: ${st.lastSuccess ?? 'never'}.` });
  }
  const dataFree = await dataFreeGb(dataDir);
  if (dataFree !== null && dataFree < s.diskAlertGb) {
    out.push({ key: 'disk-low:data', title: 'HomeHub disk space low', body: `Only ${dataFree} GB free on the data disk (alert below ${s.diskAlertGb} GB).` });
  }
  if (h.repoFreeGb !== null && h.status !== 'disabled' && h.repoFreeGb < s.diskAlertGb) {
    out.push({ key: 'disk-low:backup', title: 'HomeHub backup disk space low', body: `Only ${h.repoFreeGb} GB free on the backup disk (alert below ${s.diskAlertGb} GB).` });
  }
  return out;
}

export interface MonitorDeps { db: Db; notifiers: NotifierRegistry; dataDir: string; settings?: BackupSettings; now?: Date }

/** Send due alerts to every active admin, at most once per alert key per 24 h. Returns the keys sent. */
export async function runSystemAlerts({ db, notifiers, dataDir, settings = backupSettings(), now = new Date() }: MonitorDeps): Promise<string[]> {
  const alerts = await collectAlerts(dataDir, settings, now);
  if (!alerts.length) return [];
  const admins = await db.select().from(users).where(and(eq(users.role, 'admin'), eq(users.isActive, true)));
  const since = new Date(now.getTime() - 24 * HOUR);
  const sent: string[] = [];
  for (const a of alerts) {
    const [recent] = await db.select({ id: notifications.id }).from(notifications)
      .where(and(eq(notifications.kind, 'system.alert'), eq(notifications.entityId, a.key), gt(notifications.createdAt, since))).limit(1);
    if (recent) continue;
    for (const u of admins) {
      const delivery = await notifiers.dispatch(
        { userId: u.id, email: u.notificationPrefs.email ?? u.email, ntfyTopic: u.notificationPrefs.ntfyTopic },
        { title: a.title, body: a.body, priority: 'high' }, ['ntfy', 'email']);
      await db.insert(notifications).values({
        userId: u.id, kind: 'system.alert', title: a.title, body: a.body, entityType: 'system', entityId: a.key.slice(0, 64), delivery,
      });
    }
    sent.push(a.key);
  }
  return sent;
}

/** Wire the monitor into the job queue (every 10 minutes). Called once from buildApp. */
export async function registerBackupMonitor(o: { db: Db; jobs: JobQueue; notifiers: NotifierRegistry; config: Config; log?: (e: unknown) => void }) {
  await o.jobs.work('core.system.alerts', async () => {
    try { await runSystemAlerts({ db: o.db, notifiers: o.notifiers, dataDir: o.config.dataDir }); } catch (e) { o.log?.(e); }
  });
  await o.jobs.schedule('core.system.alerts', '*/10 * * * *');
}
