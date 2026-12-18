import { boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { people, users } from '../../core/db/schema.js';

/** A single spend. Money is integer paise. `categoryId` points at core `categories` (kind = "expense") - no FK, categories are generic. */
export const expensesExpenses = pgTable('expenses_expenses', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  amountPaise: integer('amount_paise').notNull(),
  spentOn: date('spent_on', { mode: 'string' }).notNull(),
  description: varchar('description', { length: 300 }).notNull(),
  categoryId: integer('category_id'),
  payerId: integer('payer_id').references(() => people.id, { onDelete: 'set null' }),
  paymentMethod: varchar('payment_method', { length: 20 }).notNull().default('upi'),
  merchant: varchar('merchant', { length: 160 }),
  notes: text('notes'),
  isPrivate: boolean('is_private').notNull().default(false),
  recurringId: integer('recurring_id'),
  importHash: varchar('import_hash', { length: 64 }),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('expenses_expenses_date_idx').on(t.spentOn),
  index('expenses_expenses_cat_idx').on(t.categoryId),
  index('expenses_expenses_hash_idx').on(t.importHash),
  uniqueIndex('expenses_expenses_recurring_uq').on(t.recurringId, t.spentOn),
]);

/** Monthly budget for a category (one row per category). */
export const expensesBudgets = pgTable('expenses_budgets', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  categoryId: integer('category_id').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('expenses_budgets_cat_uq').on(t.categoryId)]);

/** Recurring expense template; a daily job turns due occurrences into rows of expenses_expenses. */
export const expensesRecurring = pgTable('expenses_recurring', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  description: varchar('description', { length: 300 }).notNull(),
  amountPaise: integer('amount_paise').notNull(),
  categoryId: integer('category_id'),
  payerId: integer('payer_id').references(() => people.id, { onDelete: 'set null' }),
  paymentMethod: varchar('payment_method', { length: 20 }).notNull().default('upi'),
  merchant: varchar('merchant', { length: 160 }),
  isPrivate: boolean('is_private').notNull().default(false),
  rrule: varchar('rrule', { length: 255 }).notNull(),
  startDate: date('start_date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }),
  /** Next occurrence not yet generated (null when the series is finished). */
  nextDate: date('next_date', { mode: 'string' }),
  active: boolean('active').notNull().default(true),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
