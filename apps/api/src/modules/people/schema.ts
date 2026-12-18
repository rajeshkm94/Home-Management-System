import { boolean, integer, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { people } from '../../core/db/schema.js';

/** Extension of the core `people` row (1:1). Core owns name, birthday, blood group, phone, email, photo, contacts. */
export const peopleProfiles = pgTable('people_profiles', {
  personId: integer('person_id').primaryKey().references(() => people.id, { onDelete: 'cascade' }),
  role: varchar('role', { length: 20 }).notNull().default('other'), // parent | child | grandparent | relative | other
  isChild: boolean('is_child').notNull().default(false),
  school: varchar('school', { length: 160 }),
  allergies: text('allergies'),
  emergencyContact: varchar('emergency_contact', { length: 200 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
