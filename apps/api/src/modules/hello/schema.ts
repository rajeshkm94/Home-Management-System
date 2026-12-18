import { integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { users } from '../../core/db/schema.js';

// RULE: every table a module owns is prefixed with the module name.
export const helloNotes = pgTable('hello_notes', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  title: varchar('title', { length: 120 }).notNull(),
  body: text('body'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
