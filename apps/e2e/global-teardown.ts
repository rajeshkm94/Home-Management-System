import { existsSync } from 'node:fs';
import { request } from '@playwright/test';
import { STORAGE_STATE } from './playwright.config';
import { BASE_URL, CSRF, cleanup } from './tests/helpers';

/** Remove what the run created (skip with E2E_KEEP_DATA=1 to inspect it in the app), then end the shared session. */
export default async function globalTeardown() {
  if (!existsSync(STORAGE_STATE)) return;
  const api = await request.newContext({ baseURL: BASE_URL, storageState: STORAGE_STATE, extraHTTPHeaders: CSRF });
  if (!process.env.E2E_KEEP_DATA) {
    const removed = await cleanup(api);
    const failed = removed.filter((l) => l.startsWith('!'));
    console.log(`[e2e] cleanup: removed ${removed.length - failed.length} records${failed.length ? `, failed: ${failed.join('; ')}` : ''}`);
  }
  await api.post('/api/v1/auth/logout');   // revoke the suite's device/session
  await api.dispose();
}
