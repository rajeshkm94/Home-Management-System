import { bigint, boolean, date, index, integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { categories, people, users } from '../../core/db/schema.js';

const ts = (n: string) => timestamp(n, { withTimezone: true });

export const assetsItems = pgTable('assets_items', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  name: varchar('name', { length: 160 }).notNull(),
  categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
  room: varchar('room', { length: 80 }),
  brand: varchar('brand', { length: 80 }),
  model: varchar('model', { length: 120 }),
  serialNumber: varchar('serial_number', { length: 120 }),
  purchaseDate: date('purchase_date', { mode: 'string' }),
  pricePaise: bigint('price_paise', { mode: 'number' }),
  shop: varchar('shop', { length: 160 }),
  warrantyExpiry: date('warranty_expiry', { mode: 'string' }),
  amcExpiry: date('amc_expiry', { mode: 'string' }),
  warrantyReminderId: integer('warranty_reminder_id'),
  amcReminderId: integer('amc_reminder_id'),
  status: varchar('status', { length: 12 }).$type<'active' | 'sold' | 'disposed'>().notNull().default('active'),
  disposalDate: date('disposal_date', { mode: 'string' }),
  disposalAmountPaise: bigint('disposal_amount_paise', { mode: 'number' }),
  disposalNotes: text('disposal_notes'),
  ownerPersonId: integer('owner_person_id').references(() => people.id, { onDelete: 'set null' }),
  isPrivate: boolean('is_private').notNull().default(false),
  notes: text('notes'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('assets_items_warranty_idx').on(t.warrantyExpiry), index('assets_items_status_idx').on(t.status)]);

export const assetsServices = pgTable('assets_services', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  assetId: integer('asset_id').notNull().references(() => assetsItems.id, { onDelete: 'cascade' }),
  serviceDate: date('service_date', { mode: 'string' }).notNull(),
  vendor: varchar('vendor', { length: 160 }),
  description: text('description'),
  costPaise: bigint('cost_paise', { mode: 'number' }),
  nextDueDate: date('next_due_date', { mode: 'string' }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('assets_services_asset_idx').on(t.assetId)]);
