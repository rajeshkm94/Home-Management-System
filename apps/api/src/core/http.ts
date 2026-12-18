import type { FastifyBaseLogger, FastifyInstance, RawServerDefault } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

/** Fastify instance with the Zod type provider. Use this type for route plugins. */
export type App = FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, FastifyBaseLogger, ZodTypeProvider>;

export type Jsonify<T> = T extends Date ? string : T extends (infer U)[] ? Jsonify<U>[] : T extends object ? { [K in keyof T]: Jsonify<T[K]> } : T;
/** Convert Dates to ISO strings (what the wire format and OpenAPI schemas use). */
export function jsonify<T>(v: T): Jsonify<T> {
  if (v instanceof Date) return v.toISOString() as Jsonify<T>;
  if (Array.isArray(v)) return v.map(jsonify) as Jsonify<T>;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, jsonify(x)])) as Jsonify<T>;
  return v as Jsonify<T>;
}

export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const isoDateTime = z.iso.datetime({ offset: true });
export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export const errorSchema = z.object({ error: z.string(), message: z.string().optional() });

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}
export const notFound = (what = 'Not found') => new HttpError(404, what);
