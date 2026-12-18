import nodemailer from 'nodemailer';
import type { Config } from './config.js';

export interface Message { title: string; body?: string; url?: string; priority?: 'low' | 'default' | 'high' }
export interface Recipient { userId: number; email?: string; ntfyTopic?: string }

/** Pluggable delivery channel. Add one by implementing this and calling `registry.register()`. */
export interface Notifier {
  readonly name: string;
  configured(): boolean;
  /** Throw on failure; return normally on success. */
  send(to: Recipient, msg: Message): Promise<void>;
}

export class EmailNotifier implements Notifier {
  readonly name = 'email';
  constructor(private readonly cfg: Config['smtp']) {}
  configured() { return !!this.cfg.host; }
  async send(to: Recipient, msg: Message) {
    if (!to.email) throw new Error('recipient has no email');
    const t = nodemailer.createTransport({
      host: this.cfg.host, port: this.cfg.port, secure: this.cfg.port === 465,
      requireTLS: this.cfg.starttls && this.cfg.port !== 465,
      auth: this.cfg.user ? { user: this.cfg.user, pass: this.cfg.password } : undefined,
      connectionTimeout: 10000, socketTimeout: 15000,
    });
    await t.sendMail({ from: this.cfg.from, to: to.email, subject: msg.title, text: [msg.body, msg.url].filter(Boolean).join('\n\n') });
  }
}

export class NtfyNotifier implements Notifier {
  readonly name = 'ntfy';
  constructor(private readonly cfg: Config['ntfy']) {}
  configured() { return !!this.cfg.url; }
  async send(to: Recipient, msg: Message) {
    const topic = to.ntfyTopic ?? this.cfg.defaultTopic;
    if (!topic) throw new Error('no ntfy topic for recipient');
    const headers: Record<string, string> = { Title: encodeHeader(msg.title) };
    if (msg.priority === 'high') headers.Priority = '4';
    if (msg.priority === 'low') headers.Priority = '2';
    if (msg.url) headers.Click = msg.url;
    if (this.cfg.token) headers.Authorization = `Bearer ${this.cfg.token}`;
    const res = await fetch(`${this.cfg.url!.replace(/\/$/, '')}/${encodeURIComponent(topic)}`, {
      method: 'POST', body: msg.body || msg.title, headers, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`ntfy responded ${res.status}`);
  }
}
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

/** Stub: browser Web Push needs VAPID keys + subscription storage. Not implemented in Step 0. */
export class WebPushNotifier implements Notifier {
  readonly name = 'webpush';
  configured() { return false; }
  async send(): Promise<void> { throw new Error('web push not implemented'); }
}

export class NotifierRegistry {
  private readonly map = new Map<string, Notifier>();
  register(n: Notifier) { this.map.set(n.name, n); }
  get(name: string) { return this.map.get(name); }
  names() { return [...this.map.keys()]; }
  /** Send via each channel; never throws. Result per channel: "ok" | "skipped: why" | "error: why". */
  async dispatch(to: Recipient, msg: Message, channels: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const ch of channels) {
      const n = this.map.get(ch);
      if (!n) { out[ch] = 'skipped: unknown channel'; continue; }
      if (!n.configured()) { out[ch] = 'skipped: not configured'; continue; }
      try { await n.send(to, msg); out[ch] = 'ok'; } catch (e) { out[ch] = `error: ${(e as Error).message}`.slice(0, 200); }
    }
    return out;
  }
}

export function defaultRegistry(cfg: Config): NotifierRegistry {
  const r = new NotifierRegistry();
  r.register(new EmailNotifier(cfg.smtp));
  r.register(new NtfyNotifier(cfg.ntfy));
  r.register(new WebPushNotifier());
  return r;
}
