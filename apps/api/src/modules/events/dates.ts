/** Pure date helpers for the events module. Dates are 'YYYY-MM-DD' strings; arithmetic is done in UTC so it is timezone-safe. */
import { todayIso } from '../../core/fy.js';
import type { EventKind } from './schema.js';

export const today = () => todayIso();   // India date, not UTC
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The same month/day in `year`; Feb 29 falls back to Feb 28 in non-leap years. */
export function inYear(date: string, year: number): string {
  const mm = date.slice(5, 7); let dd = date.slice(8, 10);
  if (mm === '02' && dd === '29' && !isLeap(year)) dd = '28';
  return `${year}-${mm}-${dd}`;
}

export interface Occurrence {
  key: string;
  eventId: number | null;
  personId: number | null;
  kind: EventKind;
  title: string;
  date: string;
  endDate: string | null;
  startTime: string | null;
  allDay: boolean;
  yearly: boolean;
  /** Age (birthdays) or years completed (anniversaries/yearly events); null for one-off events. 0 = the origin year itself. */
  years: number | null;
  location: string | null;
  source: 'manual' | 'seed' | 'person';
}

export interface Source {
  id: number | null; personId: number | null; kind: EventKind; title: string; date: string; endDate: string | null;
  startTime: string | null; location: string | null; yearly: boolean; source: 'manual' | 'seed' | 'person';
}

/** All occurrences of one source inside [from, to] (inclusive). Yearly sources repeat on every anniversary from the origin year. */
export function expand(s: Source, from: string, to: string): Occurrence[] {
  const base = { eventId: s.id, personId: s.personId, kind: s.kind, title: s.title, startTime: s.startTime, allDay: !s.startTime, yearly: s.yearly, location: s.location, source: s.source };
  const keyOf = (d: string) => `${s.source === 'person' ? 'p' : 'e'}${s.source === 'person' ? s.personId : s.id}:${d}`;
  if (!s.yearly) {
    const end = s.endDate ?? s.date;
    if (s.date > to || end < from) return [];
    return [{ ...base, key: keyOf(s.date), date: s.date, endDate: s.endDate, years: null }];
  }
  const origin = Number(s.date.slice(0, 4));
  const span = s.endDate ? diffDays(s.endDate, s.date) : null;
  const out: Occurrence[] = [];
  for (let y = Math.max(origin, Number(from.slice(0, 4)) - 1); y <= Number(to.slice(0, 4)); y++) {
    const d = inYear(s.date, y);
    const end = span === null ? d : addDays(d, span);
    if (d > to || end < from) continue;
    out.push({ ...base, key: keyOf(d), date: d, endDate: span === null ? null : end, years: y - origin });
  }
  return out;
}

export const sortOccurrences = (a: Occurrence, b: Occurrence) =>
  a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.title.localeCompare(b.title);

/** Next due time for a reminder `daysBefore` the date, at 09:00 IST. */
export const reminderTime = (date: string, daysBefore: number) => new Date(`${addDays(date, -daysBefore)}T09:00:00+05:30`);

// ---- ICS (RFC 5545) ----
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const compact = (d: string) => d.replaceAll('-', '');
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = []; let cur = ''; let curBytes = 0; let limit = 75;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (curBytes + n > limit) { parts.push(cur); cur = ''; curBytes = 0; limit = 74; }
    cur += ch; curBytes += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

export interface IcsEvent { uid: string; summary: string; date: string; endDate: string | null; startTime: string | null; yearly: boolean; location: string | null; notes: string | null; remindDaysBefore: number | null }

export function buildIcs(events: IcsEvent[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HomeHub//Events//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:HomeHub'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@homehub`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(e.summary)}`);
    if (e.startTime) {
      const start = `${compact(e.date)}T${e.startTime.replace(':', '')}00`;
      lines.push(`DTSTART;TZID=Asia/Kolkata:${start}`, `DTEND;TZID=Asia/Kolkata:${compact(e.endDate ?? e.date)}T${(e.startTime.replace(':', ''))}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(e.date)}`, `DTEND;VALUE=DATE:${compact(addDays(e.endDate ?? e.date, 1))}`);
    }
    if (e.yearly) lines.push('RRULE:FREQ=YEARLY');
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (e.notes) lines.push(`DESCRIPTION:${esc(e.notes)}`);
    if (e.remindDaysBefore !== null) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.summary)}`, `TRIGGER:-P${e.remindDaysBefore}D`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
