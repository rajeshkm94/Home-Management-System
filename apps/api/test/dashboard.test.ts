import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

let t: Awaited<ReturnType<typeof makeApp>>;
let h: Record<string, string>;
beforeAll(async () => { t = await makeApp(); await t.addUser('a@home.test'); h = (await t.login('a@home.test')).headers; });
afterAll(() => t.close());

describe('dashboard', () => {
  it('requires login', async () => {
    expect((await t.app.inject({ url: '/api/v1/dashboard' })).statusCode).toBe(401);
  });

  it('aggregates module summaries as the caller and tolerates modules without one', async () => {
    const r = await t.app.inject({ url: '/api/v1/dashboard', headers: h });
    expect(r.statusCode).toBe(200);
    const d = r.json();
    const ok = d.modules.filter((m: { ok: boolean }) => m.ok).map((m: { module: string }) => m.module);
    expect(ok).toContain('events');
    expect(d.modules.find((m: { module: string }) => m.module === 'dashboard')).toBeUndefined();
    const hello = d.modules.find((m: { module: string }) => m.module === 'hello');
    if (hello) expect(hello.ok).toBe(false);   // template module has no /summary: reported, not fatal
    expect(d.widgets.every((w: { module: string; key: string }) => w.module && w.key)).toBe(true);
    expect(d.widgets.some((w: { module: string }) => w.module === 'events')).toBe(true);
  });
});
