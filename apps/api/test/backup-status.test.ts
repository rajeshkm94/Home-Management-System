import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notifications } from '../src/core/db/schema.js';
import { evaluateBackup, runSystemAlerts, type BackupSettings, type BackupStatusFile } from '../src/core/backup-status.js';
import { makeApp } from './helpers.js';

const now = new Date('2026-12-18T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const ok = (h = 2): BackupStatusFile => ({
  createdAt: hoursAgo(100), lastRun: { at: hoursAgo(h), ok: true }, lastSuccess: { at: hoursAgo(h), snapshotId: 'abc123', sizeBytes: 1234 },
  lastFailure: null, restoreTest: { at: hoursAgo(5), result: 'PASS' }, repoFreeGb: 500,
});
const ev = (f: BackupStatusFile | null, extra: Partial<Parameters<typeof evaluateBackup>[1]> = {}) =>
  evaluateBackup(f, { configured: true, staleHours: 36, now, startedAt: now.getTime() - 3600_000, ...extra });

describe('evaluateBackup', () => {
  it('disabled when no status file is configured', () => expect(ev(null, { configured: false }).status).toBe('disabled'));
  it('unknown during the start-up grace period, stale after it', () => {
    expect(ev(null).status).toBe('unknown');
    expect(ev(null, { startedAt: now.getTime() - 40 * 3600_000 }).status).toBe('stale');
  });
  it('ok after a recent success, with details', () => {
    const h = ev(ok());
    expect(h).toMatchObject({ status: 'ok', snapshotId: 'abc123', sizeBytes: 1234, restoreTest: { result: 'PASS' } });
  });
  it('stale when the last success is older than 36 h (or never happened)', () => {
    expect(ev(ok(37)).status).toBe('stale');
    expect(ev({ createdAt: hoursAgo(40), lastRun: null, lastSuccess: null }).status).toBe('stale');
    expect(ev({ createdAt: hoursAgo(3), lastRun: null, lastSuccess: null }).status).toBe('ok');
  });
  it('failed when the last run or the last restore-test failed', () => {
    expect(ev({ ...ok(30), lastRun: { at: hoursAgo(1), ok: false, step: 'pg_dump' }, lastFailure: { at: hoursAgo(1), error: 'boom' } }))
      .toMatchObject({ status: 'failed', reason: 'boom' });
    expect(ev({ ...ok(), restoreTest: { at: hoursAgo(1), result: 'FAIL', problems: ['file missing: x'] } }).status).toBe('failed');
  });
});

describe('/health backup + system alerts', () => {
  let t: Awaited<ReturnType<typeof makeApp>>;
  const dir = mkdtempSync(path.join(tmpdir(), 'homehub-backup-'));
  const statusFile = path.join(dir, 'backup-status.json');
  const write = (f: BackupStatusFile) => writeFileSync(statusFile, JSON.stringify(f));
  const settings = (o: Partial<BackupSettings> = {}): BackupSettings => ({ statusFile, staleHours: 36, diskAlertGb: 0.001, ...o });

  beforeAll(async () => {
    t = await makeApp();
    await t.addUser('admin@home.test', 'admin');
    await t.addUser('adult@home.test', 'adult');
  });
  afterAll(async () => { delete process.env.HOMEHUB_BACKUP_STATUS_FILE; await t.close(); });
  beforeEach(async () => { t.notifier.sent.length = 0; await t.db.delete(notifications); });

  it('reports disabled without a status file setting, and ok with a fresh status', async () => {
    delete process.env.HOMEHUB_BACKUP_STATUS_FILE;
    expect((await t.app.inject('/health')).json().backup.status).toBe('disabled');
    write({ ...ok(), lastRun: { at: new Date().toISOString(), ok: true }, lastSuccess: { at: new Date().toISOString(), snapshotId: 'abc123' } });
    process.env.HOMEHUB_BACKUP_STATUS_FILE = statusFile;
    const r = await t.app.inject('/api/v1/health');
    expect(r.statusCode).toBe(200);
    expect(r.json().backup).toMatchObject({ status: 'ok', snapshotId: 'abc123' });
    write({ ...ok(), lastRun: { at: new Date().toISOString(), ok: false }, lastFailure: { at: new Date().toISOString(), error: 'disk full' } });
    const f = await t.app.inject('/health');
    expect(f.statusCode).toBe(200);   // a failed backup never makes the api unhealthy
    expect(f.json().backup).toMatchObject({ status: 'failed', reason: 'disk full' });
  });

  it('alerts admins (not other users) once per failure, per day', async () => {
    write({ ...ok(30), lastRun: { at: hoursAgo(1), ok: false, step: 'pg_dump' }, lastFailure: { at: hoursAgo(1), error: 'pg_dump failed' } });
    const sent = await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: settings(), now });
    expect(sent).toEqual([`backup-failed:${hoursAgo(1)}`]);
    expect(t.notifier.sent).toHaveLength(1);
    expect(t.notifier.sent[0]!.msg.title).toMatch(/backup FAILED/);
    const rows = await t.db.select().from(notifications);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'system.alert', entityType: 'system' });
    expect(await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: settings(), now })).toEqual([]);
    expect(t.notifier.sent).toHaveLength(1);
  });

  it('alerts on a failed restore-test and on stale backups', async () => {
    write({ ...ok(40), restoreTest: { at: hoursAgo(2), result: 'FAIL', snapshotId: 'abc', problems: ['checksum mismatch: a'] } });
    const sent = await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: settings(), now });
    expect(sent).toEqual([`restore-test-failed:${hoursAgo(2)}`, 'backup-stale']);
    await t.db.delete(notifications);
    write(ok(40));
    expect(await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: settings(), now })).toEqual(['backup-stale']);
  });

  it('alerts on low disk space (data and backup disk) at most once a day', async () => {
    write({ ...ok(), repoFreeGb: 3 });
    const s = settings({ diskAlertGb: 1e9 });
    expect(await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: s, now })).toEqual(['disk-low:data', 'disk-low:backup']);
    expect(t.notifier.sent.map((x) => x.msg.title)).toEqual(['HomeHub disk space low', 'HomeHub backup disk space low']);
    const later = new Date(now.getTime() + 6 * 3600_000);
    expect(await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: s, now: later })).toEqual([]);
    write({ ...ok(), repoFreeGb: 500 });
    expect(await runSystemAlerts({ db: t.db, notifiers: t.notifiers, dataDir: dir, settings: settings(), now })).toEqual([]);
  });

  it('the monitor job is scheduled every 10 minutes', () => {
    expect(t.jobs.schedules.get('core.system.alerts')?.cron).toBe('*/10 * * * *');
  });
});
