import { sql } from 'drizzle-orm';
import {
  boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, varchar, date,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => ts('created_at').notNull().defaultNow();

export const ROLES = ['admin', 'adult', 'child', 'guest'] as const;
export type Role = (typeof ROLES)[number];

export const people = pgTable('people', {
  id: id(),
  fullName: varchar('full_name', { length: 160 }).notNull(),
  nickname: varchar('nickname', { length: 80 }),
  relation: varchar('relation', { length: 60 }),
  birthday: date('birthday', { mode: 'string' }),
  bloodGroup: varchar('blood_group', { length: 8 }),
  phone: varchar('phone', { length: 40 }),
  email: varchar('email', { length: 255 }),
  photoAttachmentId: integer('photo_attachment_id'),
  contacts: jsonb('contacts').$type<{ label: string; value: string }[]>().notNull().default(sql`'[]'::jsonb`),
  notes: text('notes'),
  isPrivate: boolean('is_private').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const users = pgTable('users', {
  id: id(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  name: varchar('name', { length: 120 }).notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  role: varchar('role', { length: 16 }).$type<Role>().notNull().default('adult'),
  isActive: boolean('is_active').notNull().default(true),
  personId: integer('person_id').references(() => people.id, { onDelete: 'set null' }),
  notificationPrefs: jsonb('notification_prefs').$type<{ email?: string; ntfyTopic?: string }>().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
});

/** A login session: web cookie session, mobile app install, or CLI. Revocable. */
export const devices = pgTable('devices', {
  id: varchar('id', { length: 32 }).primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 120 }).notNull(),
  kind: varchar('kind', { length: 12 }).$type<'web' | 'mobile' | 'cli'>().notNull(),
  secretHash: varchar('secret_hash', { length: 64 }).notNull(),
  // Mobile refresh-token rotation: the previous secret stays valid for a short grace window, so a
  // refresh whose response was lost on a flaky network can be retried without revoking the device.
  prevSecretHash: varchar('prev_secret_hash', { length: 64 }),
  rotatedAt: ts('rotated_at'),
  userAgent: varchar('user_agent', { length: 300 }),
  ip: varchar('ip', { length: 64 }),
  createdAt: createdAt(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
}, (t) => [index('devices_user_idx').on(t.userId)]);

export const apiTokens = pgTable('api_tokens', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 120 }).notNull(),
  prefix: varchar('prefix', { length: 12 }).notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
  expiresAt: ts('expires_at'),
  revokedAt: ts('revoked_at'),
});

export const attachments = pgTable('attachments', {
  id: id(),
  entityType: varchar('entity_type', { length: 60 }).notNull(),
  entityId: varchar('entity_id', { length: 64 }).notNull(),
  filename: varchar('filename', { length: 255 }).notNull(),
  contentType: varchar('content_type', { length: 120 }).notNull(),
  size: integer('size').notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  storageKey: varchar('storage_key', { length: 255 }).notNull().unique(),
  visibility: varchar('visibility', { length: 10 }).$type<'shared' | 'private'>().notNull().default('shared'),
  uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [index('attachments_entity_idx').on(t.entityType, t.entityId)]);

export const reminders = pgTable('reminders', {
  id: id(),
  ownerUserId: integer('owner_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 200 }).notNull(),
  notes: text('notes'),
  entityType: varchar('entity_type', { length: 60 }),
  entityId: varchar('entity_id', { length: 64 }),
  startAt: ts('start_at').notNull(),
  dueAt: ts('due_at').notNull(),
  rrule: varchar('rrule', { length: 255 }),
  snoozedUntil: ts('snoozed_until'),
  status: varchar('status', { length: 10 }).$type<'pending' | 'fired' | 'done'>().notNull().default('pending'),
  channels: jsonb('channels').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  lastFiredAt: ts('last_fired_at'),
  fireCount: integer('fire_count').notNull().default(0),
  doneAt: ts('done_at'),
  createdAt: createdAt(),
}, (t) => [index('reminders_due_idx').on(t.status, t.dueAt), index('reminders_entity_idx').on(t.entityType, t.entityId)]);

export const tags = pgTable('tags', {
  id: id(),
  name: varchar('name', { length: 60 }).notNull().unique(),
  color: varchar('color', { length: 9 }),
});

export const entityTags = pgTable('entity_tags', {
  tagId: integer('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  entityType: varchar('entity_type', { length: 60 }).notNull(),
  entityId: varchar('entity_id', { length: 64 }).notNull(),
}, (t) => [primaryKey({ columns: [t.tagId, t.entityType, t.entityId] }), index('entity_tags_entity_idx').on(t.entityType, t.entityId)]);

export const categories = pgTable('categories', {
  id: id(),
  kind: varchar('kind', { length: 40 }).notNull(), // namespace owned by a module, e.g. "expense", "document"
  name: varchar('name', { length: 80 }).notNull(),
  parentId: integer('parent_id'),
  icon: varchar('icon', { length: 40 }),
  color: varchar('color', { length: 9 }),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [uniqueIndex('categories_kind_name_uq').on(t.kind, t.name)]);

export const notifications = pgTable('notifications', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 40 }).notNull().default('info'),
  title: varchar('title', { length: 200 }).notNull(),
  body: text('body'),
  entityType: varchar('entity_type', { length: 60 }),
  entityId: varchar('entity_id', { length: 64 }),
  delivery: jsonb('delivery').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  readAt: ts('read_at'),
  createdAt: createdAt(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.readAt)]);

export const auditLog = pgTable('audit_log', {
  id: id(),
  at: createdAt(),
  userId: integer('user_id'),
  action: varchar('action', { length: 80 }).notNull(),
  entityType: varchar('entity_type', { length: 60 }),
  entityId: varchar('entity_id', { length: 64 }),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  ip: varchar('ip', { length: 64 }),
}, (t) => [index('audit_at_idx').on(t.at)]);

/** Responses to POSTs sent with an Idempotency-Key header (the app's offline queue), kept 24 h so a retry is not applied twice. */
export const idempotencyKeys = pgTable('idempotency_keys', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  key: varchar('key', { length: 80 }).notNull(),
  method: varchar('method', { length: 8 }).notNull(),
  url: varchar('url', { length: 300 }).notNull(),
  statusCode: integer('status_code').notNull(),
  body: text('body').notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.key] }), index('idempotency_keys_created_idx').on(t.createdAt)]);
