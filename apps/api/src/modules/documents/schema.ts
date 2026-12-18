import { boolean, date, index, integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { people, users } from '../../core/db/schema.js';

/** Document metadata. The file itself is a core Attachment (entityType "document", entityId = documents_docs.id). */
export const documentsDocs = pgTable('documents_docs', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  title: varchar('title', { length: 200 }).notNull(),
  categoryId: integer('category_id'),                 // core categories (kind = "document"); loose reference
  ownerPersonId: integer('owner_person_id').references(() => people.id, { onDelete: 'set null' }), // null = shared by the family
  isPrivate: boolean('is_private').notNull().default(false),
  docNumber: varchar('doc_number', { length: 100 }),
  issuedOn: date('issued_on', { mode: 'string' }),
  expiresOn: date('expires_on', { mode: 'string' }),
  reminderDays: integer('reminder_days').notNull().default(30),
  reminderId: integer('reminder_id'),
  notes: text('notes'),
  textContent: text('text_content'),                  // filled later by OCR (event document.ocr_done)
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('documents_docs_expiry_idx').on(t.expiresOn)]);
