import { describe, expect, it } from 'vitest';
import { moduleOf, PERMISSION_MODULES, PERMISSIONS } from '../src/common/authz/permissions.js';
import { slugFor } from '../src/modules/admin/roles.routes.js';
import {
  base32Decode,
  base32Encode,
  csrfFor,
  decrypt,
  encrypt,
  matchTotp,
  newRecoveryCodes,
  normaliseRecoveryCode,
  totpAt,
} from '../src/modules/auth/crypto.js';
import { mailText } from '../src/modules/auth/messages.js';
import {
  hashPassword,
  passwordSchema,
  pwnedPasswordsCheck,
  verifyPassword,
} from '../src/modules/auth/password.js';
import { flipBit } from './helpers.js';

describe('TOTP (RFC 6238)', () => {
  // RFC 6238 appendix B, SHA-1 secret "12345678901234567890": 8-digit 94287082 at T=59 → last 6 digits.
  const secret = base32Encode(Buffer.from('12345678901234567890'));

  it('matches the RFC test vectors', () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(totpAt(secret, Math.floor(20000000000 / 30))).toBe('353130');
  });

  it('accepts one step of drift, refuses older steps and replays', () => {
    const now = 1111111109_000;
    const step = Math.floor(now / 30_000);
    expect(matchTotp(secret, totpAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(matchTotp(secret, totpAt(secret, step + 1), null, now)).toBe(step + 1);
    expect(matchTotp(secret, totpAt(secret, step - 2), null, now)).toBeNull();
    expect(matchTotp(secret, totpAt(secret, step), step, now)).toBeNull(); // already used
    expect(matchTotp(secret, 'abcdef', null, now)).toBeNull();
  });

  it('round-trips base32', () => {
    const buf = Buffer.from([0, 1, 2, 250, 255, 7, 9]);
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
  });
});

describe('secrets at rest', () => {
  const key = 'ab'.repeat(32);
  it('encrypts with AES-GCM and refuses tampering or the wrong key', () => {
    const sealed = encrypt('JBSWY3DPEHPK3PXP', key);
    expect(sealed).not.toContain('JBSWY3DP');
    expect(decrypt(sealed, key)).toBe('JBSWY3DPEHPK3PXP');
    // One real bit flipped in every byte position of every part: each must fail authentication.
    const [iv, tag, data] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'));
    for (const [part, length] of [
      ['iv', iv!.length],
      ['tag', tag!.length],
      ['data', data!.length],
    ] as const)
      for (let byte = 0; byte < length; byte++) {
        const altered = flipBit(sealed, part, byte);
        expect(altered).not.toBe(sealed);
        // The GCM check itself rejects it (lengths and encoding are still valid).
        expect(() => decrypt(altered, key)).toThrow(/unable to authenticate/);
      }
    expect(() => decrypt(sealed, 'cd'.repeat(32))).toThrow();
  });

  it('refuses a truncated authentication tag or a malformed value', () => {
    const sealed = encrypt('JBSWY3DPEHPK3PXP', key);
    const [iv, tag, data] = sealed.split('.');
    const short = Buffer.from(tag!, 'base64url').subarray(0, 12).toString('base64url');
    expect(() => decrypt([iv, short, data].join('.'), key)).toThrow('malformed ciphertext');
    expect(() => decrypt(`${iv}.${tag}`, key)).toThrow();
    expect(() => decrypt('not-sealed', key)).toThrow();
  });

  it('refuses wrong IV and tag lengths, extra segments, invalid characters and non-canonical encodings', () => {
    const sealed = encrypt('JBSWY3DPEHPK3PXP', key);
    const [iv, tag, data] = sealed.split('.') as [string, string, string];
    const bytes = (p: string) => Buffer.from(p, 'base64url');
    const enc = (b: Buffer) => b.toString('base64url');
    const malformed = [
      [enc(bytes(iv).subarray(0, 11)), tag, data], // 11-byte IV
      [enc(Buffer.concat([bytes(iv), Buffer.from([0])])), tag, data], // 13-byte IV
      [iv, enc(Buffer.concat([bytes(tag), Buffer.from([0])])), data], // 17-byte tag
      [iv, enc(bytes(tag).subarray(0, 15)), data], // 15-byte tag
      [iv, tag, data, 'extra'], // a fourth segment
      [iv, tag, `${data}!!`], // characters outside base64url
      [iv, tag, `${data}=`], // padding
      [`${iv} `, tag, data], // whitespace
    ].map((p) => p.join('.'));
    // Non-canonical: a 16-byte tag is 22 characters with 4 unused bits; changing one decodes to the same bytes.
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const last = tag.at(-1)!;
    const twin = tag.slice(0, -1) + B64[B64.indexOf(last) ^ 1];
    expect(bytes(twin).equals(bytes(tag))).toBe(true);
    malformed.push([iv, twin, data].join('.'));
    for (const v of malformed) expect(() => decrypt(v, key), v).toThrow('malformed ciphertext');
    expect(decrypt(sealed, key)).toBe('JBSWY3DPEHPK3PXP'); // the canonical value still opens
  });

  it('derives a CSRF token that differs per session and does not reveal it', () => {
    expect(csrfFor('a')).not.toBe(csrfFor('b'));
    expect(csrfFor('a')).toBe(csrfFor('a'));
    expect(csrfFor('session-token')).not.toContain('session-token');
  });

  it('makes 10 distinct recovery codes, normalised for typing', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    expect(normaliseRecoveryCode(` ${codes[0]!.toUpperCase()} `)).toBe(codes[0]!.replace('-', ''));
  });
});

describe('password policy (Q-27)', () => {
  const valid = (p: string) => passwordSchema.safeParse(p).success;

  it('needs 12 to 128 characters, counted as characters, with no composition rules', () => {
    expect(valid('a'.repeat(11))).toBe(false);
    expect(valid('a'.repeat(12))).toBe(true);
    expect(valid('a'.repeat(128))).toBe(true);
    expect(valid('a'.repeat(129))).toBe(false);
    // Passphrases with spaces and non-Latin characters are fine; 12 Devanagari/emoji characters count as 12.
    expect(valid('correct horse battery staple')).toBe(true);
    expect(valid('नमस्ते नेपाल यात्रा')).toBe(true);
    expect(valid('🏍️'.repeat(6))).toBe(true);
  });

  it('hashes with Argon2id (OWASP parameters), never trims, and normalises Unicode', async () => {
    const h = await hashPassword(' passphrase with spaces ');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(h, ' passphrase with spaces ')).toBe(true);
    expect(await verifyPassword(h, 'passphrase with spaces')).toBe(false);
    const composed = await hashPassword('café café café');
    expect(await verifyPassword(composed, 'café café café')).toBe(true);
    expect(await verifyPassword('not a hash', 'x')).toBe(false);
  });
});

describe('breached-password check (k-anonymity)', () => {
  // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
  const fakeFetch = (body: string, seen: string[]) =>
    (async (url: string | URL) => {
      seen.push(String(url));
      return new Response(body, { status: 200 });
    }) as typeof fetch;

  it('sends only the 5-character prefix and finds a listed suffix', async () => {
    const seen: string[] = [];
    const check = pwnedPasswordsCheck(
      fakeFetch('1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\nABC:0', seen),
    );
    expect(await check('password')).toBe(true);
    expect(seen).toEqual(['https://api.pwnedpasswords.com/range/5BAA6']);
  });

  it('passes an unlisted password and ignores padding entries with count 0', async () => {
    const check = pwnedPasswordsCheck(fakeFetch('1E4C9B93F3F0682250B6CF8331B7EE68FD8:0', []));
    expect(await check('password')).toBe(false);
  });

  it('fails open (and reports) when the service answers with an error status', async () => {
    const errors: unknown[] = [];
    const failing = (async () => new Response('busy', { status: 503 })) as typeof fetch;
    expect(await pwnedPasswordsCheck(failing, (e) => errors.push(e))('password')).toBe(false);
    expect(String(errors[0])).toContain('503');
  });

  it('fails open (and reports) when the service is down', async () => {
    const errors: unknown[] = [];
    const down = (async () => {
      throw new Error('network');
    }) as typeof fetch;
    expect(await pwnedPasswordsCheck(down, (e) => errors.push(e))('password')).toBe(false);
    expect(errors).toHaveLength(1);
  });
});

describe('email texts (Q-17)', () => {
  it('falls back to English for a key the Nepali catalogue does not have yet', () => {
    expect(mailText('ne', 'passwordChanged')).toEqual(mailText('en', 'passwordChanged'));
    expect(mailText('en', 'verifyEmail', 'https://x/verify-email#token=t').text).toContain('#token=t');
  });
});

describe('roles (S1.3a)', () => {
  it('derives a valid, stable slug from a role name', () => {
    expect(slugFor('Content team')).toBe('content_team');
    expect(slugFor('  Content -- Team!! ')).toBe('content_team');
    expect(slugFor('Café Moderators')).toBe('cafe_moderators');
    expect(slugFor('2026 reviewers')).toBe('role_2026_reviewers');
    expect(slugFor('A'.repeat(60))).toBe('a'.repeat(40));
    expect(slugFor('a_ ' + 'b'.repeat(37) + ' c')).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
    // No Latin letters or digits: a random fallback, still valid.
    const nepali = slugFor('प्रशासक');
    expect(nepali).toMatch(/^role_[0-9a-f]{8}$/);
    expect(slugFor('प्रशासक')).not.toBe(nepali);
  });

  it('puts every registry key in exactly one known module', () => {
    for (const key of PERMISSIONS) expect(PERMISSION_MODULES).toContain(moduleOf(key));
    for (const module of PERMISSION_MODULES)
      expect(PERMISSIONS.filter((k) => moduleOf(k) === module).length).toBeGreaterThan(0);
  });
});
