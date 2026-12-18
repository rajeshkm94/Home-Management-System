import { boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { people, users } from '../../core/db/schema.js';

const ts = (n: string) => timestamp(n, { withTimezone: true });

export type EventKind = 'birthday' | 'anniversary' | 'appointment' | 'festival' | 'holiday' | 'other';

/** Calendar entries. Birthdays of people are NOT stored here: they are computed from core `people.birthday`. */
export const eventsItems = pgTable('events_items', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  title: varchar('title', { length: 160 }).notNull(),
  kind: varchar('kind', { length: 16 }).$type<EventKind>().notNull().default('other'),
  /** First (or only) date, YYYY-MM-DD. For yearly events the year is the origin year (used for the "years" count). */
  date: date('date', { mode: 'string' }).notNull(),
  endDate: date('end_date', { mode: 'string' }),
  /** 'HH:MM' local time, null = all day. */
  startTime: varchar('start_time', { length: 5 }),
  location: varchar('location', { length: 200 }),
  notes: text('notes'),
  yearly: boolean('yearly').notNull().default(false),
  personId: integer('person_id').references(() => people.id, { onDelete: 'set null' }),
  /** Days before to remind (0 = on the day); null = no reminder. */
  remindDaysBefore: integer('remind_days_before'),
  reminderId: integer('reminder_id'),
  isPrivate: boolean('is_private').notNull().default(false),
  /** 'manual' | 'seed'. Seeded festivals have a stable sourceKey so seeding is idempotent. */
  source: varchar('source', { length: 12 }).notNull().default('manual'),
  sourceKey: varchar('source_key', { length: 80 }),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('events_items_date_idx').on(t.date), uniqueIndex('events_items_source_key_idx').on(t.sourceKey)]);

/** One yearly reminder per (person, user) for the person's birthday. */
export const eventsBirthdayReminders = pgTable('events_birthday_reminders', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  personId: integer('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  reminderId: integer('reminder_id').notNull(),
  birthday: date('birthday', { mode: 'string' }).notNull(),
}, (t) => [uniqueIndex('events_bday_rem_idx').on(t.personId, t.userId)]);
