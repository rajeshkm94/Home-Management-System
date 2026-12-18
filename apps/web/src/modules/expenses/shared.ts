export const METHODS = ['cash', 'upi', 'card', 'credit_card', 'netbanking', 'cheque', 'other'] as const;
export const METHOD_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Debit card', credit_card: 'Credit card', netbanking: 'Net banking', cheque: 'Cheque', other: 'Other' };

export interface Category { id: number; name: string }
export interface Person { id: number; fullName: string }
export interface Expense {
  id: number; amountPaise: number; spentOn: string; description: string; categoryId: number | null; payerId: number | null;
  paymentMethod: string; merchant: string | null; notes: string | null; isPrivate: boolean; recurringId: number | null;
}
export interface MonthLine { categoryId: number | null; category: string; spentPaise: number; count: number; budgetPaise: number | null; usedPercent: number | null }
export interface MonthReport { month: string; totalSpentPaise: number; totalBudgetPaise: number; budgetUsedPercent: number | null; categories: MonthLine[] }
export interface Recurring {
  id: number; description: string; amountPaise: number; categoryId: number | null; payerId: number | null; paymentMethod: string;
  isPrivate: boolean; rrule: string; startDate: string; endDate: string | null; nextDate: string | null; active: boolean;
}

export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const toPaise = (rupees: string) => Math.round(Number(rupees) * 100);
export const fieldCls = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
