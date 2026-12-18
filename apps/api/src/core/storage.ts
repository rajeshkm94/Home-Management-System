import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';

export interface StoredFile { key: string; size: number; sha256: string }

/** File storage interface. LocalStorage is the only implementation (S3/MinIO could be added later). */
export interface Storage {
  save(stream: Readable, opts: { maxBytes: number; ext?: string }): Promise<StoredFile>;
  open(key: string): Readable;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

export class FileTooLargeError extends Error { constructor() { super('File too large'); } }

export class LocalStorage implements Storage {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Invalid storage key');
    return p;
  }

  async save(stream: Readable, opts: { maxBytes: number; ext?: string }): Promise<StoredFile> {
    const d = new Date();
    const ext = (opts.ext ?? '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
    const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${ext}`;
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    const hash = createHash('sha256');
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (size > opts.maxBytes) return cb(new FileTooLargeError());
        hash.update(chunk); cb(null, chunk);
      },
    });
    try {
      await pipeline(stream, meter, createWriteStream(file, { flags: 'wx' }));
    } catch (e) {
      await rm(file, { force: true });
      throw e;
    }
    return { key, size, sha256: hash.digest('hex') };
  }
  open(key: string): Readable { return createReadStream(this.resolve(key)); }
  async exists(key: string): Promise<boolean> { try { await stat(this.resolve(key)); return true; } catch { return false; } }
  async delete(key: string): Promise<void> { await rm(this.resolve(key), { force: true }); }
}
