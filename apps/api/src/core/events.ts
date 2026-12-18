import { EventEmitter } from 'node:events';

/**
 * Typed in-process pub/sub. Modules extend the map via declaration merging:
 *
 *   declare module '../../core/events.js' {
 *     interface EventMap { 'bill.uploaded': { billId: number } }
 *   }
 */
export interface EventMap {
  'reminder.due': { reminderId: number; ownerUserId: number; title: string; entityType: string | null; entityId: string | null };
  'user.created': { userId: number };
  'attachment.created': { attachmentId: number; entityType: string; entityId: string };
  'attachment.deleted': { attachmentId: number; entityType: string; entityId: string };
  [event: string]: unknown;
}
export type EventName = keyof EventMap & string;
type Handler<K extends EventName> = (payload: EventMap[K], event: K) => void | Promise<void>;

export class EventBus {
  private readonly em = new EventEmitter();
  constructor(private readonly onError: (err: unknown, event: string) => void = console.error) {
    this.em.setMaxListeners(100);
  }

  /** Subscribe to an event. Pattern `"bill.*"` or `"*"` match several. Returns an unsubscribe fn. */
  on<K extends EventName>(event: K | `${string}.*` | '*', handler: Handler<K>): () => void {
    const wrapped = (name: string, payload: EventMap[K]) => {
      if (!matches(event, name)) return;
      try {
        const r = handler(payload, name as K);
        if (r instanceof Promise) r.catch((e) => this.onError(e, name));
      } catch (e) { this.onError(e, name); }
    };
    this.em.on('*', wrapped);
    return () => this.em.off('*', wrapped);
  }

  /** Fire-and-forget: handler errors are logged, never thrown to the publisher. */
  publish<K extends EventName>(event: K, payload: EventMap[K]): void {
    this.em.emit('*', event, payload);
  }
}

function matches(pattern: string, name: string): boolean {
  if (pattern === '*' || pattern === name) return true;
  return pattern.endsWith('.*') && name.startsWith(pattern.slice(0, -1));
}
