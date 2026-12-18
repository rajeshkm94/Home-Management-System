/**
 * TEMPLATE MODULE - copy this folder to start a new module (see docs/MODULE_CONTRACT.md).
 * `template = true` keeps it out of production unless HOMEHUB_LOAD_TEMPLATE_MODULES=true. Remove that line in a real module.
 */
import { desc } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../../core/audit.js';
import { WRITERS } from '../../core/auth.js';
import { jsonify } from '../../core/http.js';
import type { ModuleContext } from '../../core/modules.js';
import { helloNotes } from './schema.js';

export const template = true;

// Add your events to the typed map (no core file edit needed).
declare module '../../core/events.js' {
  interface EventMap { 'hello.note_created': { noteId: number } }
}

const note = z.object({ id: z.number(), title: z.string(), body: z.string().nullable(), createdBy: z.number().nullable(), createdAt: z.string() });

export async function register({ app, db, bus, boss }: ModuleContext) {
  // `app` is scoped: this is GET /api/v1/hello/notes, and login is already required.
  app.get('/notes', { schema: { tags: ['hello'], response: { 200: z.array(note) } } }, async () =>
    (await db.select().from(helloNotes).orderBy(desc(helloNotes.id)).limit(100)).map(jsonify));

  app.post('/notes', {
    onRequest: app.requireRole(...WRITERS),
    schema: { tags: ['hello'], body: z.object({ title: z.string().min(1).max(120), body: z.string().max(5000).nullish() }), response: { 201: note } },
  }, async (req, reply) => {
    const [n] = await db.insert(helloNotes).values({ ...req.body, createdBy: req.auth.user.id }).returning();
    await audit(db, { userId: req.auth.user.id, action: 'hello.note_create', entityType: 'hello_note', entityId: n!.id });
    bus.publish('hello.note_created', { noteId: n!.id });      // other modules subscribe with bus.on(...)
    reply.code(201);
    return jsonify(n!);
  });

  // Modules react to events instead of importing each other.
  bus.on('reminder.due', (p) => app.log.debug({ p }, 'hello saw reminder.due'));

  // Background work: queue names are prefixed with the module name. Concurrency is 1.
  await boss.work('hello.cleanup', async () => { /* e.g. delete old notes */ });
  await boss.schedule('hello.cleanup', '0 3 * * *');
}
