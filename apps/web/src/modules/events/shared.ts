export type Kind = 'birthday' | 'anniversary' | 'appointment' | 'festival' | 'holiday' | 'other';
export interface Occurrence {
  key: string; eventId: number | null; personId: number | null; kind: Kind; title: string; date: string; endDate: string | null;
  startTime: string | null; allDay: boolean; yearly: boolean; years: number | null; location: string | null; source: 'manual' | 'seed' | 'person';
}
export interface EventItem {
  id: number; title: string; kind: Kind; date: string; endDate: string | null; startTime: string | null; location: string | null;
  notes: string | null; yearly: boolean; remindDaysBefore: number | null; isPrivate: boolean; source: string;
}
export const KIND_LABEL: Record<Kind, string> = { birthday: 'Birthday', anniversary: 'Anniversary', appointment: 'Appointment', festival: 'Festival', holiday: 'Holiday', other: 'Other' };
export const KIND_DOT: Record<Kind, string> = {
  birthday: 'bg-pink-500', anniversary: 'bg-rose-500', appointment: 'bg-blue-500', festival: 'bg-amber-500', holiday: 'bg-green-600', other: 'bg-slate-500',
};
export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
export const todayStr = () => { const d = new Date(); return ymd(d.getFullYear(), d.getMonth(), d.getDate()); };
/** "turns 31" / "5 yrs" suffix for birthdays and anniversaries. */
export function yearsLabel(o: Pick<Occurrence, 'kind' | 'years'>) {
  if (o.years === null || o.years <= 0) return '';
  if (o.kind === 'birthday') return `turns ${o.years}`;
  if (o.kind === 'anniversary') return `${o.years} ${o.years === 1 ? 'yr' : 'yrs'}`;
  return '';
}
export const formatDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
