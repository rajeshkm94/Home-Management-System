import { fyOf } from '@/lib/format';

export const BILL_TYPES = ['electricity', 'water', 'gas', 'internet', 'mobile', 'dth', 'other'] as const;
export type BillType = (typeof BILL_TYPES)[number];
export const TYPE_LABEL: Record<BillType, string> = { electricity: 'Electricity', water: 'Water', gas: 'Gas', internet: 'Internet', mobile: 'Mobile', dth: 'DTH', other: 'Other' };

export interface Bill {
  id: number; billType: BillType; provider: string; consumerNo: string | null; periodStart: string | null; periodEnd: string | null; billDate: string | null;
  dueDate: string; units: number | null; amountPaise: number; status: 'unpaid' | 'paid'; paidOn: string | null; paidAmountPaise: number | null;
  paymentMethod: string | null; remindDaysBefore: number; notes: string | null; isPrivate: boolean; fy: string; overdue: boolean; scanId: number | null;
}
export interface Parsed {
  billType: BillType | null; provider: string | null; consumerNo: string | null; units: number | null; amountPaise: number | null;
  dueDate: string | null; billDate: string | null; periodStart: string | null; periodEnd: string | null;
}
export interface Scan { id: number; status: 'awaiting_upload' | 'queued' | 'running' | 'done' | 'unavailable' | 'failed'; parsed: Parsed | null; error: string | null }
export interface Stats {
  fy: string; type: BillType; providers: string[];
  series: { month: string; label: string; units: number; amountPaise: number; count: number }[];
  totals: { count: number; units: number; amountPaise: number; paidPaise: number; unpaidPaise: number; avgPerUnitPaise: number | null };
}

/** Last 6 financial years, newest first (e.g. "2026-27"). */
export function fyOptions(): string[] {
  const cur = Number(fyOf(new Date()).slice(0, 4));
  return Array.from({ length: 6 }, (_, i) => { const y = cur - i; return `${y}-${String((y + 1) % 100).padStart(2, '0')}`; });
}
export const toPaise = (rupees: string) => Math.round(Number(rupees.replace(/,/g, '')) * 100);
export const toRupeesInput = (paise: number | null | undefined) => (paise == null ? '' : String(paise / 100));
export const selectCls = 'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
