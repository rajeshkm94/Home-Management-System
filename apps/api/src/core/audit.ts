import type { Db } from './db/client.js';
import { auditLog } from './db/schema.js';

export interface AuditEntry {
  userId?: number | null;
  action: string;           // e.g. "auth.login", "person.update"
  entityType?: string;
  entityId?: string | number;
  detail?: Record<string, unknown>;
  ip?: string;
}
export async function audit(db: Db, e: AuditEntry): Promise<void> {
  await db.insert(auditLog).values({
    userId: e.userId ?? null, action: e.action, entityType: e.entityType ?? null,
    entityId: e.entityId == null ? null : String(e.entityId), detail: e.detail ?? {}, ip: e.ip ?? null,
  });
}
