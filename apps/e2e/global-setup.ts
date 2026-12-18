import { mkdirSync } from 'node:fs';
import { STORAGE_STATE } from './playwright.config';
import { BASE_URL, apiClient, cleanup } from './tests/helpers';

/** Wait for the stack, log in once for all tests (cookie saved as storage state), remove leftovers of earlier runs. */
export default async function globalSetup() {
  let lastErr = '';
  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`${BASE_URL}/health`); if (r.ok) { lastErr = ''; break; } lastErr = `HTTP ${r.status}`; }
    catch (e) { lastErr = (e as Error).message; }
    await new Promise((res) => setTimeout(res, 2000));
  }
  if (lastErr) throw new Error(`HomeHub is not reachable at ${BASE_URL}/health (${lastErr}). Start the stack first.`);
  const api = await apiClient();
  const removed = await cleanup(api);
  if (removed.length) console.log(`[e2e] removed ${removed.length} leftover E2E records`);
  mkdirSync('.auth', { recursive: true });
  await api.storageState({ path: STORAGE_STATE });
  await api.dispose();
}
