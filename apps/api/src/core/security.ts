import argon2 from 'argon2';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const hashPassword = (pw: string) => argon2.hash(pw, { type: argon2.argon2id });
export async function verifyPassword(hash: string, pw: string): Promise<boolean> {
  try { return await argon2.verify(hash, pw); } catch { return false; }
}
// Burned when the user doesn't exist so timing doesn't reveal valid emails.
let dummy: Promise<string> | undefined;
export async function burnPasswordCheck(pw: string): Promise<void> {
  dummy ??= hashPassword('dummy-password');
  await verifyPassword(await dummy, pw);
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomSecret = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const newId = () => randomBytes(16).toString('hex');
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
