// End-to-end API smoke test against the running Docker stack (through Caddy on :80).
//   node scripts/smoke.mjs
//   BASE=http://homehub.lan EMAIL=me@example.com PASSWORD=... node scripts/smoke.mjs
//   KEEP=1 keeps the records it creates (by default they are deleted at the end; people profiles have no delete).
const BASE = (process.env.BASE ?? process.env.BASE_URL ?? 'http://localhost').replace(/\/$/, '');
const EMAIL = process.env.EMAIL ?? 'smoke@homehub.local';
const PASSWORD = process.env.PASSWORD ?? 'smoke-test-pass-123';
const created = [];   // API paths to DELETE at the end
const track = (r, path) => { if (r.status === 201 && r.json?.id != null) created.push(`${path}/${r.json.id}`); return r; };
let cookie = '';
const results = [];
const ok = (name, cond, detail = '') => { results.push([cond ? 'PASS' : 'FAIL', name, detail]); };

async function call(method, path, body, raw = false) {
  const headers = { cookie, 'x-requested-with': 'homehub' };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(BASE + path, { method, headers, body: payload });
  const set = r.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json: raw ? text : json, headers: r.headers };
}
const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (n) => iso(new Date(Date.now() + n * 86400000));

// Minimal valid PDF with a text layer (exercises the pdftotext path of the OCR provider).
function makePdf(lines) {
  const content = 'BT /F1 11 Tf 50 750 Td 14 TL ' + lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) '`).join(' ') + ' ET';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: 'application/pdf' });
}

const upload = (entityType, entityId, blob, filename) => {
  const fd = new FormData();
  fd.append('entityType', entityType); fd.append('entityId', String(entityId)); fd.append('file', blob, filename);
  return call('POST', '/api/v1/attachments', fd);
};

// ---- auth
let r = await call('GET', '/api/v1/auth/me');
ok('unauthenticated /me is rejected', r.status === 401, `got ${r.status}`);
r = await call('POST', '/api/v1/auth/login', { email: EMAIL, password: PASSWORD, deviceName: 'smoke.mjs' });
ok('login (cookie)', r.status === 200 && !!cookie, `got ${r.status} as ${EMAIL}`);
if (r.status !== 200) { console.error(`Cannot log in to ${BASE} as ${EMAIL} (${r.status}). Set EMAIL / PASSWORD.`); process.exit(1); }
r = await call('GET', '/api/v1/auth/me');
ok('/me after login', r.status === 200 && r.json.email === EMAIL.toLowerCase(), `got ${r.status}`);

// ---- mobile (Android app) API: bearer tokens, client config, refresh rotation, idempotent POSTs
// Bearer requests carry no cookie. Login and refresh are rate-limited (10/min per IP), so this section stays small.
const mobileDevices = [];   // device ids to revoke at the end
async function api(method, path, { token, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}
const tokenLogin = async (name) => {
  const t = await api('POST', '/api/v1/auth/token', { body: { email: EMAIL, password: PASSWORD, deviceName: name } });
  if (t.json?.deviceId) mobileDevices.push(t.json.deviceId);
  return t;
};
const short = (x) => JSON.stringify(x).slice(0, 150);

let t = await tokenLogin('smoke.mjs (mobile 1)');
ok('mobile: token login', t.status === 200 && t.json.tokenType === 'Bearer' && !!t.json.accessToken && !!t.json.refreshToken && !!t.json.deviceId,
  `got ${t.status} ${short(t.json)}`);
const access1 = t.json?.accessToken;
const refresh0 = t.json?.refreshToken;
r = await api('GET', '/api/v1/auth/me', { token: access1 });
ok('mobile: bearer token works', r.status === 200 && r.json.email === EMAIL.toLowerCase(), `got ${r.status}`);

r = await api('GET', '/api/v1/auth/client-config');
ok('mobile: client-config needs auth', r.status === 401, `got ${r.status}`);
r = await api('GET', '/api/v1/auth/client-config', { token: access1 });
const cc = r.json ?? {};
const strOrNull = (v) => v === null || typeof v === 'string';
ok('mobile: client-config shape', r.status === 200 && typeof cc.serverTime === 'string' && !Number.isNaN(Date.parse(cc.serverTime))
  && typeof cc.accessTokenMinutes === 'number' && typeof cc.maxUploadBytes === 'number' && cc.maxUploadBytes > 0
  && typeof cc.ntfy?.enabled === 'boolean' && strOrNull(cc.ntfy?.url) && strOrNull(cc.ntfy?.topic)
  && (cc.ntfy?.enabled || (cc.ntfy?.url === null && cc.ntfy?.topic === null)), `got ${r.status} ${short(cc)}`);

// Refresh rotation with the 60 s grace window: the same old refresh token twice (a retry after a lost response)
// works both times and the retry gets yet another token. The token the "lost" first response handed out is then
// stale: presenting it counts as theft, revokes the device, and every token of that device stops working.
const r1 = await api('POST', '/api/v1/auth/token/refresh', { body: { refreshToken: refresh0 } });
ok('mobile: refresh rotates the token', r1.status === 200 && !!r1.json.refreshToken && r1.json.refreshToken !== refresh0, `got ${r1.status}`);
const r2 = await api('POST', '/api/v1/auth/token/refresh', { body: { refreshToken: refresh0 } });
ok('mobile: refresh retry within grace window', r2.status === 200 && !!r2.json.refreshToken
  && r2.json.refreshToken !== r1.json?.refreshToken && r2.json.refreshToken !== refresh0, `got ${r2.status} ${short(r2.json)}`);
r = await api('POST', '/api/v1/auth/token/refresh', { body: { refreshToken: r1.json?.refreshToken } });
ok('mobile: superseded refresh token is rejected', r.status === 401, `got ${r.status}`);
r = await api('POST', '/api/v1/auth/token/refresh', { body: { refreshToken: r2.json?.refreshToken } });
ok('mobile: reuse revoked the device (latest refresh token dead)', r.status === 401, `got ${r.status}`);
r = await api('GET', '/api/v1/auth/me', { token: r2.json?.accessToken });
ok('mobile: reuse revoked the device (access token dead)', r.status === 401, `got ${r.status}`);
r = await call('GET', '/api/v1/auth/devices');
ok('mobile: revoked device left the device list', r.status === 200 && Array.isArray(r.json) && !r.json.some((d) => d.id === mobileDevices[0]),
  `got ${r.status}`);

// Idempotency-Key: the offline queue retries POSTs; a replay returns the stored response and saves nothing new.
t = await tokenLogin('smoke.mjs (mobile 2)');
ok('mobile: second token login', t.status === 200, `got ${t.status}`);
const access2 = t.json?.accessToken;
const idemKey = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const idemDesc = `Smoke idempotent ${idemKey}`;
const expenseBody = { amountPaise: 4321, spentOn: iso(today), description: idemDesc };
const e1 = track(await api('POST', '/api/v1/expenses/', { token: access2, body: expenseBody, headers: { 'idempotency-key': idemKey } }), '/api/v1/expenses');
ok('idempotency: first POST creates', e1.status === 201 && e1.json.id != null && e1.headers.get('idempotent-replay') === null,
  `got ${e1.status} ${short(e1.json)}`);
const e2 = track(await api('POST', '/api/v1/expenses/', { token: access2, body: expenseBody, headers: { 'idempotency-key': idemKey } }), '/api/v1/expenses');
ok('idempotency: repeat is replayed', e2.status === 201 && e2.json.id === e1.json?.id && e2.headers.get('idempotent-replay') === 'true',
  `got ${e2.status} id ${e2.json?.id} vs ${e1.json?.id}, replay=${e2.headers.get('idempotent-replay')}`);
r = await api('GET', `/api/v1/expenses/?q=${encodeURIComponent(idemKey)}`, { token: access2 });
ok('idempotency: only one row saved', r.status === 200 && r.json.items?.filter((x) => x.description === idemDesc).length === 1,
  `got ${r.status} ${r.json.items?.length} rows`);
r = track(await api('POST', '/api/v1/documents/', { token: access2, body: { title: 'Smoke idem conflict' }, headers: { 'idempotency-key': idemKey } }), '/api/v1/documents');
ok('idempotency: same key on another endpoint is refused', r.status === 409, `got ${r.status} ${short(r.json)}`);
// dedupe: the replay tracked the same expense twice
for (let i = created.length - 1; i >= 0; i--) if (created.indexOf(created[i]) !== i) created.splice(i, 1);

// ---- web app served by Caddy
r = await call('GET', '/', undefined, true);
ok('web app index served', r.status === 200 && /<div id="root"/.test(r.json), `got ${r.status}`);
r = await call('GET', '/manifest.webmanifest', undefined, true);
ok('PWA manifest served', r.status === 200, `got ${r.status}`);
r = await call('GET', '/expenses', undefined, true);
ok('SPA deep link falls back to index', r.status === 200 && /<div id="root"/.test(r.json), `got ${r.status}`);

// ---- people
r = await call('POST', '/api/v1/people/profiles', { fullName: 'Smoke Child', birthday: '2018-06-15', bloodGroup: 'B+' });
ok('people: create profile', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);

// ---- documents + attachment + search
r = track(await call('POST', '/api/v1/documents/', { title: 'Smoke Passport', expiresOn: inDays(40), docNumber: 'Z1234567' }), '/api/v1/documents');
ok('documents: create with expiry', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
const docId = r.json.id;
r = await upload('document', docId, makePdf(['Passport scan']), 'passport.pdf');
ok('documents: upload file', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
const attId = r.json.id;
r = await call('GET', `/api/v1/attachments/${attId}/download`, undefined, true);
ok('documents: download file', r.status === 200 && r.json.startsWith('%PDF'), `got ${r.status}`);
r = await call('GET', '/api/v1/documents/?q=passport');
ok('documents: full-text search', r.status === 200 && r.json.some?.((d) => d.id === docId), `got ${r.status}`);

// ---- expenses + CSV import
r = track(await call('POST', '/api/v1/expenses/', { amountPaise: 125050, spentOn: iso(today), description: 'Smoke groceries' }), '/api/v1/expenses');
ok('expenses: create', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
r = await call('GET', '/api/v1/expenses/summary');
ok('expenses: summary', r.status === 200 && r.json.module === 'expenses', `got ${r.status}`);

// ---- bills: manual + OCR scan pipeline
r = track(await call('POST', '/api/v1/bills/items', { provider: 'TPCODL', dueDate: inDays(5), amountPaise: 184000 }), '/api/v1/bills/items');
ok('bills: create manual', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
r = await call('GET', '/api/v1/bills/ocr/status');
ok('bills: OCR available in container', r.status === 200 && JSON.stringify(r.json).includes('true'), JSON.stringify(r.json).slice(0, 150));
r = await call('POST', '/api/v1/bills/scans', {});
ok('bills: start scan', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
const scanId = r.json.id;
const billText = ['TP Central Odisha Distribution Ltd', 'Electricity Bill', 'Bill Date: 01-12-2026', 'Units Consumed: 245',
  'Due Date: 20-12-2026', 'Total Amount Payable: Rs. 1,842.00'];
r = await upload('bill_scan', scanId, makePdf(billText), 'bill.pdf');
ok('bills: upload scan file', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
let scan;
for (let i = 0; i < 30; i++) {
  await new Promise((res) => setTimeout(res, 2000));
  scan = (await call('GET', `/api/v1/bills/scans/${scanId}`)).json;
  if (scan.status && !['queued', 'processing'].includes(scan.status)) break;
}
ok('bills: OCR job finished', scan?.status === 'done' || scan?.status === 'parsed' || scan?.status === 'ready', `status=${scan?.status} ${JSON.stringify(scan).slice(0, 300)}`);
const parsed = JSON.stringify(scan ?? {});
ok('bills: parsed amount 1842', /184200|1842/.test(parsed), parsed.slice(0, 300));
ok('bills: parsed units 245', /245/.test(parsed));
ok('bills: parsed due date 2026-12-20', /2026-12-20/.test(parsed));

// ---- assets
r = track(await call('POST', '/api/v1/assets/items', { name: 'Smoke Fridge', warrantyExpiry: inDays(20) }), '/api/v1/assets/items');
ok('assets: create with warranty', r.status === 201 && r.json.warrantyExpiry === inDays(20), `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);

// ---- society
r = track(await call('POST', '/api/v1/society/dues', { title: 'Smoke maintenance', dueDate: inDays(3), amountPaise: 250000 }), '/api/v1/society/dues');
ok('society: create due', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);

// ---- events
r = track(await call('POST', '/api/v1/events/items', { title: 'Smoke anniversary', date: inDays(10) }), '/api/v1/events/items');
ok('events: create', r.status === 201, `got ${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
r = await call('GET', '/api/v1/events/export.ics', undefined, true);
ok('events: ICS export', r.status === 200 && r.json.includes('BEGIN:VCALENDAR'), `got ${r.status}`);

// ---- dashboard aggregates everything
r = await call('GET', '/api/v1/dashboard');
const mods = JSON.stringify(r.json);
ok('dashboard: aggregate', r.status === 200, `got ${r.status}`);
for (const m of ['documents', 'expenses', 'bills', 'assets', 'society', 'events'])
  ok(`dashboard: includes ${m}`, mods.includes(`"${m}"`));
ok('dashboard: shows smoke records', /Smoke Passport|Smoke Fridge|Smoke maintenance|Smoke anniversary/.test(mods));

// ---- reminders were created by modules
r = await call('GET', '/api/v1/reminders');
ok('reminders: created by modules', r.status === 200 && Array.isArray(r.json) ? r.json.length > 0 : JSON.stringify(r.json).includes('dueAt'), `got ${r.status}`);

// ---- leave the household as we found it (the bill made from the OCR scan is not saved, so nothing else to remove)
if (!process.env.KEEP) {
  let removed = 0;
  for (const path of created.reverse()) if ((await call('DELETE', path)).status === 200) removed++;
  ok('cleanup: created records deleted', removed === created.length, `${removed}/${created.length}`);
}
// Mobile devices are always revoked (even with KEEP): remote sign-out, as Settings > Devices does on the web.
for (const id of mobileDevices) await call('DELETE', `/api/v1/auth/devices/${id}`);
r = await call('GET', '/api/v1/auth/devices');
ok('cleanup: smoke mobile devices revoked', r.status === 200 && !r.json.some?.((d) => mobileDevices.includes(d.id)), `got ${r.status}`);
await call('POST', '/api/v1/auth/logout');   // revoke this run's device session

for (const [s, n, d] of results) console.log(`${s}  ${n}${s === 'FAIL' && d ? '  -> ' + d : ''}`);
const fails = results.filter((x) => x[0] === 'FAIL').length;
console.log(`\n${results.length - fails}/${results.length} passed`);
process.exit(fails ? 1 : 0);
