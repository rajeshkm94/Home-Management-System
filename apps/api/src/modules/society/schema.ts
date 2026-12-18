import { bigint, boolean, date, index, integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { users } from '../../core/db/schema.js';

const ts = (n: string) => timestamp(n, { withTimezone: true });

/** One row per dues period (monthly/quarterly maintenance) or special levy. */
export const societyDues = pgTable('society_dues', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  kind: varchar('kind', { length: 12 }).$type<'maintenance' | 'levy'>().notNull().default('maintenance'),
  title: varchar('title', { length: 160 }).notNull(),
  periodStart: date('period_start', { mode: 'string' }),
  dueDate: date('due_date', { mode: 'string' }).notNull(),
  amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
  status: varchar('status', { length: 8 }).$type<'unpaid' | 'paid'>().notNull().default('unpaid'),
  paidDate: date('paid_date', { mode: 'string' }),
  paidAmountPaise: bigint('paid_amount_paise', { mode: 'number' }),
  paymentMethod: varchar('payment_method', { length: 40 }),
  receiptNo: varchar('receipt_no', { length: 80 }),
  reminderId: integer('reminder_id'),
  notes: text('notes'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('society_dues_status_due_idx').on(t.status, t.dueDate)]);

export const societyNotices = pgTable('society_notices', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  title: varchar('title', { length: 200 }).notNull(),
  body: text('body'),
  noticeDate: date('notice_date', { mode: 'string' }).notNull(),
  pinned: boolean('pinned').notNull().default(false),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const societyContacts = pgTable('society_contacts', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  role: varchar('role', { length: 60 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  phone: varchar('phone', { length: 40 }),
  email: varchar('email', { length: 255 }),
  notes: text('notes'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
