import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** 32 random bytes, base64url: session tokens, email and reset links, invitations (TD-06). */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Tokens are high-entropy, so a fast hash is enough to make a database leak useless. */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// The CSRF token is derived from the session token, so it rotates with the session and needs no storage.
// Reading the CSRF token never reveals the session token (HMAC keyed by it).
export const csrfFor = (sessionToken: string) =>
  createHmac('sha256', sessionToken).update('csrf').digest('base64url');

// AES-256-GCM (Node's crypto) for secrets we must read back: TOTP secrets, queued emails. Format:
// iv.tag.ciphertext, base64url; 12-byte random IV, 16-byte tag.
export function encrypt(plain: string, keyHex: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

// Canonical unpadded base64url only: Buffer.from() skips invalid characters and ignores unused bits, so
// without this check several different strings would decode to the same value.
const decodeCanonical = (part: string) => {
  const bytes = Buffer.from(part, 'base64url');
  return /^[A-Za-z0-9_-]*$/.test(part) && bytes.toString('base64url') === part ? bytes : null;
};

export function decrypt(sealed: string, keyHex: string): string {
  const parts = sealed.split('.');
  const [iv, tag, data] = parts.map(decodeCanonical);
  // Exactly iv.tag.ciphertext, a 12-byte IV and a full 16-byte tag: GCM would otherwise accept a truncated
  // tag, which weakens authentication.
  if (parts.length !== 3 || iv?.length !== 12 || tag?.length !== 16 || !data)
    throw new Error('malformed ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// ---- TOTP (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps), what every authenticator app supports ----

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secretB32)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}

export const currentStep = (nowMs = Date.now()) => Math.floor(nowMs / 30_000);

/**
 * Returns the matching time step (one step of clock drift either way), or null. The caller stores the step
 * and refuses any step at or before it, so a code is never accepted twice.
 */
export function matchTotp(secretB32: string, code: string, lastStep: number | null, nowMs = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const now = currentStep(nowMs);
  for (const step of [now - 1, now, now + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (safeEqual(totpAt(secretB32, step), code)) return step;
  }
  return null;
}

/** 10 one-time recovery codes, shown once, stored hashed (SECURITY_ARCHITECTURE §2.6). */
export function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    const c = base32Encode(randomBytes(8)).slice(0, 10).toLowerCase();
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
}

export const normaliseRecoveryCode = (code: string) => code.trim().toLowerCase().replace(/[\s-]/g, '');
