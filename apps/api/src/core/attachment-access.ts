import type { User } from './auth.js';

/**
 * Lets the module that owns an entity type decide who may see, upload to, or delete the attachments of its records.
 * Without a guard, core falls back to the attachment's own `visibility` flag (shared, or private to uploader + admins).
 * With a guard, the user must pass the guard (e.g. can see the parent document) AND the attachment's own flag.
 */
export type AttachmentGuard = (entityId: string, user: User) => boolean | Promise<boolean>;

export class AttachmentGuards {
  private guards = new Map<string, { owner: string; guard: AttachmentGuard }>();

  register(owner: string, entityType: string, guard: AttachmentGuard) {
    const existing = this.guards.get(entityType);
    if (existing && existing.owner !== owner) throw new Error(`Attachment guard for "${entityType}" already registered by module ${existing.owner}`);
    this.guards.set(entityType, { owner, guard });
  }

  get(entityType: string): AttachmentGuard | undefined {
    return this.guards.get(entityType)?.guard;
  }
}
