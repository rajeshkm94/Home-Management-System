import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Anything that can turn a bill image/PDF into text. Swap the implementation without touching routes. */
export interface OcrProvider {
  readonly name: string;
  /** False when the engine's binary is not installed: callers fall back to manual entry. */
  available(): Promise<boolean>;
  /** `file` is a path on local disk (a temp copy of the attachment). */
  recognize(file: string, contentType: string): Promise<string>;
}

interface RunResult { code: number | null; stdout: string; stderr: string; missing: boolean }

function run(cmd: string, args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '', stderr = '', done = false;
    const finish = (r: RunResult) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    // No shell: arguments are never interpreted. Output is capped to keep memory small on a 4 GB box.
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ code: null, stdout, stderr: 'timeout', missing: false }); }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => { if (stdout.length < 2_000_000) stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { if (stderr.length < 20_000) stderr += d.toString('utf8'); });
    child.on('error', (e: NodeJS.ErrnoException) => finish({ code: null, stdout, stderr: e.message, missing: e.code === 'ENOENT' }));
    child.on('close', (code) => finish({ code, stdout, stderr, missing: false }));
  });
}

async function hasBinary(cmd: string, args: string[]): Promise<boolean> {
  const r = await run(cmd, args, 5000);
  return !r.missing && r.code !== null;
}

/** tesseract CLI for images; PDFs use pdftotext (text PDFs) and fall back to pdftoppm + tesseract (scanned PDFs). */
export class TesseractCliProvider implements OcrProvider {
  readonly name = 'tesseract-cli';
  private cache: { at: number; ok: boolean } | null = null;
  constructor(private readonly opts: { tesseract?: string; lang?: string; timeoutMs?: number } = {}) {}
  private get bin() { return this.opts.tesseract ?? 'tesseract'; }
  private get timeout() { return this.opts.timeoutMs ?? 120_000; }

  async available(): Promise<boolean> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.ok;
    const ok = await hasBinary(this.bin, ['--version']);
    this.cache = { at: Date.now(), ok };
    return ok;
  }

  private async tesseract(image: string): Promise<string> {
    const r = await run(this.bin, [image, 'stdout', '-l', this.opts.lang ?? 'eng', '--psm', '6'], this.timeout);
    if (r.missing) throw new Error('tesseract is not installed');
    if (r.code !== 0) throw new Error(`tesseract failed: ${r.stderr.slice(0, 200)}`);
    return r.stdout;
  }

  async recognize(file: string, contentType: string): Promise<string> {
    if (contentType !== 'application/pdf') return this.tesseract(file);
    const t = await run('pdftotext', ['-layout', '-f', '1', '-l', '2', file, '-'], 30_000);
    if (!t.missing && t.code === 0 && t.stdout.trim().length > 40) return t.stdout;
    const dir = await mkdtemp(path.join(tmpdir(), 'bills-pdf-'));
    try {
      const p = await run('pdftoppm', ['-r', '200', '-f', '1', '-l', '2', '-png', file, path.join(dir, 'p')], 60_000);
      if (p.missing) throw new Error('PDF has no text layer and pdftoppm (poppler-utils) is not installed');
      if (p.code !== 0) throw new Error('could not render PDF');
      let text = '';
      for (const f of (await readdir(dir)).filter((x) => x.endsWith('.png')).sort()) text += `\n${await this.tesseract(path.join(dir, f))}`;
      return text;
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
}

/** Test double / future cloud provider hook. */
export class StaticOcrProvider implements OcrProvider {
  readonly name = 'static';
  constructor(private readonly text: string | null) {}
  async available() { return this.text !== null; }
  async recognize() { return this.text ?? ''; }
}

export async function withTempCopy<T>(read: () => NodeJS.ReadableStream, ext: string, fn: (file: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'bills-ocr-'));
  const file = path.join(dir, `scan${ext.replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10)}`);
  try {
    const chunks: Buffer[] = [];
    for await (const c of read()) chunks.push(Buffer.from(c as Buffer));
    await writeFile(file, Buffer.concat(chunks));
    return await fn(file);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
