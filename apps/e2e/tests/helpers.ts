import { expect, request, type APIRequestContext, type Locator, type Page } from '@playwright/test';

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost';
export const EMAIL = process.env.E2E_EMAIL ?? 'smoke@homehub.local';
export const PASSWORD = process.env.E2E_PASSWORD ?? 'smoke-test-pass-123';
/** Every record the suite creates starts with this prefix, so cleanup can find it. */
export const PREFIX = 'E2E';
/** Cookie-authenticated writes must carry this header (CSRF guard). */
export const CSRF = { 'x-requested-with': 'homehub' };

/** Short unique token, e.g. "k3x9q7", so each test run creates its own records. */
export const uid = () => Math.random().toString(36).slice(2, 8);

/** YYYY-MM-DD in IST (the server's calendar), `days` from today. */
export function isoDay(days = 0): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/** "₹12,34,567.50" exactly like the web app's formatPaise. */
export const inr = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * A form control found by its visible label text (an optional trailing "*" is ignored).
 * Prefers the accessible name (getByLabel). Falls back to the control that directly follows a
 * <label> that is not linked to it (htmlFor missing) - see FINDINGS.md F-01.
 */
export function field(scope: Page | Locator, label: string): Locator {
  const re = new RegExp(`^\\s*${esc(label)}\\s*\\*?\\s*$`, 'i');
  const byLabel = scope.getByLabel(re);
  const bySibling = scope.locator('label').filter({ hasText: re })
    .locator('xpath=following-sibling::*[self::input or self::select or self::textarea][1]');
  return byLabel.or(bySibling).first();
}

/** Click a button by accessible name, ignoring hidden copies (desktop sidebar vs mobile bottom nav). */
export const visibleButton = (page: Page | Locator, name: string | RegExp) =>
  page.getByRole('button', { name }).filter({ visible: true }).first();

/** Sign out from wherever the UI puts it: the desktop sidebar, or the mobile "More" page. */
export async function signOut(page: Page) {
  const btn = page.getByRole('button', { name: /sign out|log ?out/i }).filter({ visible: true });
  if (!(await btn.count())) await page.getByRole('link', { name: /^more$/i }).filter({ visible: true }).first().click();
  await btn.first().click();
}

/** Logged-in API client for seeding and cleanup (the UI is what the tests check). */
export async function apiClient(): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: CSRF });
  const r = await ctx.post('/api/v1/auth/login', { data: { email: EMAIL, password: PASSWORD, deviceName: 'playwright-e2e' } });
  if (!r.ok()) throw new Error(`E2E login as ${EMAIL} failed: ${r.status()} ${await r.text()}`);
  return ctx;
}

/** POST JSON through the page's own (cookie) session and return the created record. */
export async function seed<T = { id: number }>(page: Page, path: string, data: unknown): Promise<T> {
  const r = await page.request.post(`/api/v1${path}`, { headers: CSRF, data });
  expect(r.status(), `${path}: ${await r.text()}`).toBe(201);
  return r.json() as Promise<T>;
}

/** Minimal one-page PDF with a real text layer (the OCR provider reads it with pdftotext). */
export function makePdf(lines: string[]): Buffer {
  const content = 'BT /F1 11 Tf 50 750 Td 14 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ') + ' ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n'; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Delete every record whose name/title starts with PREFIX (people profiles have no delete endpoint). */
export async function cleanup(api: APIRequestContext): Promise<string[]> {
  const removed: string[] = [];
  const mine = (s: unknown) => typeof s === 'string' && s.startsWith(PREFIX);
  const sweep = async (list: string, del: (id: number) => string, name: (x: Record<string, unknown>) => unknown, pick = (j: unknown) => j as Record<string, unknown>[]) => {
    const r = await api.get(`/api/v1${list}`);
    if (!r.ok()) { removed.push(`! ${list} -> ${r.status()}`); return; }
    for (const x of pick(await r.json()).filter((x) => mine(name(x)))) {
      const d = await api.delete(`/api/v1${del(x.id as number)}`);
      removed.push(`${d.ok() ? '-' : '!'} ${del(x.id as number)} ${String(name(x))}`);
    }
  };
  await sweep(`/documents?q=${PREFIX}&limit=200`, (id) => `/documents/${id}`, (x) => x.title);
  await sweep(`/expenses?q=${PREFIX}&limit=500`, (id) => `/expenses/${id}`, (x) => x.description, (j) => (j as { items: Record<string, unknown>[] }).items);
  await sweep(`/bills/items?q=${PREFIX}&limit=500`, (id) => `/bills/items/${id}`, (x) => x.provider);
  await sweep(`/assets/items?q=${PREFIX}`, (id) => `/assets/items/${id}`, (x) => x.name);
  await sweep('/society/dues', (id) => `/society/dues/${id}`, (x) => x.title);
  await sweep('/events/items', (id) => `/events/items/${id}`, (x) => x.title);
  return removed;
}
