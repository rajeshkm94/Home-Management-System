import { createHash } from 'node:crypto';

/** Minimal RFC4180 CSV parser (quotes, escaped quotes, CRLF, embedded newlines). */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', inQ = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQ) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  const score = (d: string) => (head.match(new RegExp(d === '\t' ? '\t' : `\\${d}`, 'g')) ?? []).length;
  return [',', ';', '\t', '|'].map((d) => [d, score(d)] as const).sort((a, b) => b[1] - a[1])[0]![0];
}

/** Quote a value for CSV output (also neutralises spreadsheet formula injection). */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? '' : String(v);
  if (/^[=+@]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'DD-MM-YYYY', 'MM/DD/YYYY', 'DD/MM/YY', 'DD-MMM-YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Parse a bank-statement date to 'YYYY-MM-DD' or null. */
export function parseDate(raw: string, fmt: DateFormat): string | null {
  const s = raw.trim().replace(/\s+\d{1,2}:\d{2}.*$/, '');
  let y: number, m: number, d: number;
  const parts = s.split(/[-/.\s]+/);
  if (parts.length !== 3) return null;
  const [a, b, c] = parts as [string, string, string];
  switch (fmt) {
    case 'YYYY-MM-DD': [y, m, d] = [Number(a), Number(b), Number(c)]; break;
    case 'MM/DD/YYYY': [m, d, y] = [Number(a), Number(b), Number(c)]; break;
    case 'DD/MM/YY': [d, m, y] = [Number(a), Number(b), 2000 + Number(c)]; break;
    case 'DD-MMM-YYYY': [d, m, y] = [Number(a), MONTHS.indexOf(b.slice(0, 3).toLowerCase()) + 1, Number(c)]; break;
    default: [d, m, y] = [Number(a), Number(b), Number(c)];
  }
  if (![y, m, d].every(Number.isInteger) || m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

/** "1,234.50", "₹ 1,234.50", "(500)", "500 Dr" -> paise (absolute value) or null. Empty -> 0. */
export function parseAmountPaise(raw: string | undefined): number | null {
  if (raw == null) return 0;
  const s = raw.replace(/[₹,\s]|rs\.?|inr|dr|cr/gi, '').replace(/^\((.*)\)$/, '$1').replace(/^-/, '');
  if (s === '') return 0;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

export const normalizeDesc = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
export const importHash = (date: string, paise: number, desc: string) =>
  createHash('sha256').update(`${date}|${paise}|${normalizeDesc(desc)}`).digest('hex');

export function suggestMapping(headers: string[]) {
  const find = (re: RegExp) => { const i = headers.findIndex((h) => re.test(h)); return i >= 0 ? i : null; };
  return {
    date: find(/date/i),
    description: find(/narration|description|particulars|details|remarks/i),
    debit: find(/debit|withdraw|dr\b/i),
    credit: find(/credit|deposit|cr\b/i),
    amount: find(/^amount|txn amount|transaction amount/i),
  };
}
