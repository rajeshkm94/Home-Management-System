/** INR + Indian financial year (April-March) helpers. Dates are 'YYYY-MM-DD' strings or Date (local). */

export interface FinancialYear { label: string; start: string; end: string; startYear: number }

/** The household's time zone (decision 4: India). "Today" must come from here, never from `toISOString()` (UTC). */
export const APP_TIME_ZONE = 'Asia/Kolkata';
const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Calendar date (YYYY-MM-DD) of an instant in India. Between 00:00 and 05:30 IST this differs from the UTC date. */
export const isoDateInIndia = (at: Date = new Date()): string => ymd.format(at);
/** Today's date in India, YYYY-MM-DD. */
export const todayIso = (): string => isoDateInIndia();
/** Pure calendar arithmetic on a YYYY-MM-DD string (no time zone involved). */
export const addDaysIso = (iso: string, days: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
function parts(d: Date | string): { y: number; m: number; d: number } {
  if (typeof d === 'string') { const [y, m, dd] = d.slice(0, 10).split('-').map(Number); return { y: y!, m: m!, d: dd! }; }
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

/** Financial year containing the date. fyOf('2026-03-31').label === '2025-26'. */
export function fyOf(d: Date | string): FinancialYear {
  const { y, m } = parts(d);
  const startYear = m >= 4 ? y : y - 1;
  return fyFromStartYear(startYear);
}
export function fyFromStartYear(startYear: number): FinancialYear {
  return {
    startYear,
    label: `${startYear}-${pad((startYear + 1) % 100)}`,
    start: iso(startYear, 4, 1),
    end: iso(startYear + 1, 3, 31),
  };
}
/** Parse '2025-26' (or '2025'). */
export function parseFy(label: string): FinancialYear {
  const m = /^(\d{4})(?:-\d{2})?$/.exec(label);
  if (!m) throw new Error(`Invalid financial year: ${label}`);
  return fyFromStartYear(Number(m[1]));
}
/** Month index within FY: April=1 ... March=12. */
export function fyMonthIndex(d: Date | string): number {
  const { m } = parts(d);
  return ((m - 4 + 12) % 12) + 1;
}

/** Format a number as INR with lakh/crore grouping: 1234567.5 -> "₹12,34,567.50". */
export function formatInr(amount: number | string, opts: { decimals?: number; symbol?: boolean } = {}): string {
  const { decimals = 2, symbol = true } = opts;
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(n)) throw new Error('formatInr: not a number');
  const neg = n < 0;
  const [intPart, frac] = Math.abs(n).toFixed(decimals).split('.') as [string, string | undefined];
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${neg ? '-' : ''}${symbol ? '₹' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}
/** Rupees (number) -> integer paise, avoiding float drift. Store money as paise (integer). */
export const toPaise = (rupees: number) => Math.round(rupees * 100);
export const fromPaise = (paise: number) => paise / 100;
