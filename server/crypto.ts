import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(sha256(a)), y = Buffer.from(sha256(b));
  return timingSafeEqual(x, y);
};

/** AES-256-GCM. `context` is authenticated, so a value cannot be moved to another field. */
export function seal(key: Buffer, plain: string | Buffer, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain as any), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

export function open(key: Buffer, sealed: string, context: string): Buffer {
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1') throw new Error('Unknown encryption version');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url')).setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]);
}

export const hmac = (key: Buffer, s: string) => createHmac('sha256', key).update(s).digest('hex');

/**
 * One slow derivation gives two independent halves: `kek` unlocks the vault and is never stored,
 * `verifier` is stored (hashed) to check the password.
 */
export function derive(password: string, salt: string): Promise<{ kek: Buffer; verifier: string }> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), 64, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (err, out) =>
      err ? reject(err) : resolve({ kek: out.subarray(0, 32), verifier: sha256(out.subarray(32)) })));
}

// ---- TOTP (RFC 6238: SHA-1, 30 seconds, 6 digits) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string {
  let bits = 0, acc = 0, out = '';
  for (const b of buf) {
    acc = (acc << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(acc >>> (bits - 5)) & 31]; bits -= 5; }
    acc &= (1 << bits) - 1;
  }
  return bits ? out + B32[(acc << (5 - bits)) & 31] : out;
}

export function totpAt(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', secret).update(msg).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Returns the matched time step, or null. Pass the last used step so a code works once. */
export function checkTotp(secret: Buffer, code: string, lastStep: number, now = Date.now()): number | null {
  const step = Math.floor(now / 30_000);
  for (const s of [step, step - 1, step + 1]) if (s > lastStep && safeEqual(totpAt(secret, s), code)) return s;
  return null;
}
