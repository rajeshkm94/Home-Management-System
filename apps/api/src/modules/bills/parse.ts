import type { BillType, ParsedBill } from './schema.js';

/** Regex heuristics for Indian utility bills (Tata Power / TPCODL / OESCOM / BSES style). Pure: text in, fields out. */

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

function isoDate(d: number, m: number, y: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const NUM_DATE = /\b(\d{1,2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{4}|\d{2})\b/;
const DMY_MON = /\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*([A-Za-z]{3,9})[\s\-/.,]*(\d{4}|\d{2})\b/;
const MON_DMY = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/;

/** First date found in `s` (Indian order: day first). */
export function findDate(s: string): string | null {
  const cands: { idx: number; iso: string | null }[] = [];
  let m = NUM_DATE.exec(s);
  if (m) cands.push({ idx: m.index, iso: isoDate(+m[1]!, +m[2]!, +m[3]!) });
  m = DMY_MON.exec(s);
  const mon1 = m ? (MONTHS[m[2]!.toLowerCase()] ?? MONTHS[m[2]!.toLowerCase().slice(0, 3)]) : undefined;
  if (m && mon1 !== undefined) cands.push({ idx: m.index, iso: isoDate(+m[1]!, mon1, +m[3]!) });
  m = MON_DMY.exec(s);
  if (m && MONTHS[m[1]!.toLowerCase().slice(0, 3)] !== undefined) cands.push({ idx: m.index, iso: isoDate(+m[2]!, MONTHS[m[1]!.toLowerCase().slice(0, 3)]!, +m[3]!) });
  return cands.filter((c) => c.iso).sort((a, b) => a.idx - b.idx)[0]?.iso ?? null;
}

const AMOUNT = /(?:₹|Rs\.?|INR|\$|%)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/;

/** First plausible money value in `s`, as paise. */
export function findAmountPaise(s: string): number | null {
  const m = AMOUNT.exec(s);
  if (!m) return null;
  const v = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(v) && v > 0 && v < 10_000_000 ? Math.round(v * 100) : null;
}

/** Text after the first label that matches, up to `span` characters (stays on the same / next line). */
function after(text: string, labels: RegExp[], span: number): string | null {
  for (const re of labels) {
    const m = re.exec(text);
    if (m) return text.slice(m.index + m[0].length, m.index + m[0].length + span);
  }
  return null;
}
const L = (src: string) => new RegExp(src, 'i');

const AMOUNT_LABELS = [
  L('total\\s+amount\\s+payable'), L('net\\s+amount\\s+payable'), L('net\\s+payable(?:\\s+amount)?'), L('amount\\s+payable'),
  L('total\\s+amount\\s+due'), L('total\\s+bill\\s+amount'), L('current\\s+bill\\s+amount'), L('amount\\s+due'), L('bill\\s+amount'), L('net\\s+amount'), L('total\\s+amount'), L('amount\\s+to\\s+be\\s+paid'),
];
const DUE_LABELS = [L('payment\\s+due\\s+date'), L('due\\s+date'), L('last\\s+date\\s+of\\s+payment'), L('last\\s+date\\s+for\\s+payment'), L('pay\\s+(?:by|before)'), L('due\\s+on'), L('due\\s+by')];
const BILL_DATE_LABELS = [L('bill\\s+date'), L('date\\s+of\\s+issue'), L('invoice\\s+date'), L('bill\\s+dt'), L('issue\\s+date')];
const UNITS_LABELS = [L('units?\\s+consumed'), L('total\\s+units?'), L('net\\s+units?'), L('consumption\\s*\\(?\\s*(?:kwh|units?)?\\s*\\)?'), L('energy\\s+consumed'), L('units?\\s+billed'), L('billed\\s+units?')];
const CONSUMER_RE = /\b(?:consumer|customer|account|connection|service|ca|k)\s*(?:no\.?|number|id|#)\s*[:.-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/i;

const PROVIDERS: { re: RegExp; name: string; type: BillType }[] = [
  { re: /tata\s*power[\s-]*(?:central|northern|southern|western)?\s*odisha|tpcodl/i, name: 'TPCODL', type: 'electricity' },
  { re: /tpnodl/i, name: 'TPNODL', type: 'electricity' }, { re: /tpsodl/i, name: 'TPSODL', type: 'electricity' }, { re: /tpwodl/i, name: 'TPWODL', type: 'electricity' },
  { re: /tata\s*power/i, name: 'Tata Power', type: 'electricity' },
  { re: /oescom|odisha\s+electricity/i, name: 'OESCOM', type: 'electricity' },
  { re: /bses\s+(?:rajdhani|yamuna)/i, name: 'BSES', type: 'electricity' }, { re: /adani\s+electricity/i, name: 'Adani Electricity', type: 'electricity' },
  { re: /msedcl|mahavitaran/i, name: 'MSEDCL', type: 'electricity' }, { re: /bescom/i, name: 'BESCOM', type: 'electricity' },
  { re: /torrent\s+power/i, name: 'Torrent Power', type: 'electricity' }, { re: /cesu/i, name: 'CESU', type: 'electricity' },
  { re: /indraprastha\s+gas|\bigl\b/i, name: 'Indraprastha Gas', type: 'gas' }, { re: /mahanagar\s+gas/i, name: 'Mahanagar Gas', type: 'gas' },
  { re: /adani\s+total\s+gas/i, name: 'Adani Total Gas', type: 'gas' },
  { re: /airtel/i, name: 'Airtel', type: 'mobile' }, { re: /reliance\s+jio|\bjio\b/i, name: 'Jio', type: 'mobile' },
  { re: /vodafone|\bvi\b\s+(?:postpaid|bill)/i, name: 'Vi', type: 'mobile' }, { re: /bsnl/i, name: 'BSNL', type: 'internet' },
  { re: /tata\s*play|dish\s*tv|d2h|sun\s*direct/i, name: 'DTH', type: 'dth' },
];

function guessType(text: string): BillType | null {
  const t = text.toLowerCase();
  if (/\b(kwh|electricity|energy\s+charges?|meter\s+reading)\b/.test(t) || /units?\s+consumed/.test(t)) return 'electricity';
  if (/\b(water\s+(?:bill|charges?|supply)|jal\s+board|kl\b)/.test(t)) return 'water';
  if (/\b(png|lpg|piped\s+natural\s+gas|scm\b)/.test(t)) return 'gas';
  if (/\b(broadband|fibre|fiber|internet|data\s+usage)\b/.test(t)) return 'internet';
  if (/\b(postpaid|mobile\s+number|talktime)\b/.test(t)) return 'mobile';
  if (/\b(dth|set[\s-]?top\s+box|subscriber\s+id)\b/.test(t)) return 'dth';
  return null;
}

export function parseBillText(raw: string): ParsedBill {
  const text = raw.replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const out: ParsedBill = { billType: null, provider: null, consumerNo: null, units: null, amountPaise: null, dueDate: null, billDate: null, periodStart: null, periodEnd: null };

  for (const p of PROVIDERS) if (p.re.test(text)) { out.provider = p.name; out.billType = p.type; break; }
  out.billType = out.billType ?? guessType(text);

  const amt = after(text, AMOUNT_LABELS, 80);
  out.amountPaise = amt ? findAmountPaise(amt.replace(/^[\s:()a-z.]*(?:on|before|by)?\s*(?:or\s+before)?\s*due\s+date/i, '')) : null;
  // when the first label found a date instead of an amount (e.g. "Amount payable by 12/03/2026 Rs 900"), skip dates
  if (amt && out.amountPaise === null) out.amountPaise = findAmountPaise(amt.replace(NUM_DATE, ' '));

  const due = after(text, DUE_LABELS, 40);
  out.dueDate = due ? findDate(due) : null;
  const bill = after(text, BILL_DATE_LABELS, 40);
  out.billDate = bill ? findDate(bill) : null;

  const units = after(text, UNITS_LABELS, 40);
  const um = units ? /(\d{1,6}(?:,\d{3})*(?:\.\d{1,2})?)/.exec(units) : null;
  if (um) out.units = Number(um[1]!.replace(/,/g, ''));
  else { const k = /(\d{1,6}(?:\.\d{1,2})?)\s*(?:kwh|units?)\b/i.exec(text); if (k) out.units = Number(k[1]); }

  const c = CONSUMER_RE.exec(text);
  if (c && /\d/.test(c[1]!)) out.consumerNo = c[1]!.replace(/[-/]+$/, '');

  const per = /(?:billing\s+period|bill\s+period|period)\s*[:-]?\s*(.{0,60})/i.exec(text);
  if (per) {
    const [a, b] = per[1]!.split(/\s+(?:to|-|–)\s+/i);
    const d1 = a ? findDate(a) : null, d2 = b ? findDate(b) : null;
    if (d1 && d2) { out.periodStart = d1; out.periodEnd = d2; }
  }
  return out;
}
