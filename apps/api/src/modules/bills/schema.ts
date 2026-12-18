import { boolean, date, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { people, users } from '../../core/db/schema.js';

export const BILL_TYPES = ['electricity', 'water', 'gas', 'internet', 'mobile', 'dth', 'other'] as const;
export type BillType = (typeof BILL_TYPES)[number];

/** Fields the OCR parser could pre-fill (all optional; the user confirms before saving). */
export interface ParsedBill {
  billType: BillType | null;
  provider: string | null;
  consumerNo: string | null;
  units: number | null;
  amountPaise: number | null;
  dueDate: string | null;
  billDate: string | null;
  periodStart: string | null;
  periodEnd: string | null;
}

export const billsBills = pgTable('bills_bills', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  billType: varchar('bill_type', { length: 20 }).$type<BillType>().notNull().default('electricity'),
  provider: varchar('provider', { length: 120 }).notNull(),
  consumerNo: varchar('consumer_no', { length: 60 }),
  periodStart: date('period_start', { mode: 'string' }),
  periodEnd: date('period_end', { mode: 'string' }),
  billDate: date('bill_date', { mode: 'string' }),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  /** Date used for FY filtering and trend buckets: billDate ?? periodEnd ?? dueDate. */
  refDate: date('ref_date', { mode: 'string' }).notNull(),
  units: doublePrecision('units'),
  amountPaise: integer('amount_paise').notNull(),
  status: varchar('status', { length: 10 }).$type<'unpaid' | 'paid'>().notNull().default('unpaid'),
  paidOn: date('paid_on', { mode: 'string' }),
  paidAmountPaise: integer('paid_amount_paise'),
  paymentMethod: varchar('payment_method', { length: 40 }),
  remindDaysBefore: integer('remind_days_before').notNull().default(3),
  reminderId: integer('reminder_id'),
  notes: text('notes'),
  isPrivate: boolean('is_private').notNull().default(false),
  ownerPersonId: integer('owner_person_id').references(() => people.id, { onDelete: 'set null' }),
  scanId: integer('scan_id'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('bills_bills_ref_idx').on(t.refDate), index('bills_bills_due_idx').on(t.status, t.dueDate)]);

/** One uploaded bill file going through OCR, before the user confirms and saves a bill. */
export const billsScans = pgTable('bills_scans', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  status: varchar('status', { length: 16 }).$type<'awaiting_upload' | 'queued' | 'running' | 'done' | 'unavailable' | 'failed'>().notNull().default('awaiting_upload'),
  attachmentId: integer('attachment_id'),
  rawText: text('raw_text'),
  parsed: jsonb('parsed').$type<ParsedBill>(),
  error: varchar('error', { length: 300 }),
  billId: integer('bill_id'),
  createdBy: integer('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
