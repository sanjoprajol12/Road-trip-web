import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';

// Password policy (Q-27, decided 2026-11-29). The same for riders and staff:
// 12–128 characters, no composition rules, spaces and any Unicode allowed (passphrases, password managers).
// Passwords are never trimmed; they are NFKC-normalised so the same passphrase typed on two keyboards matches.
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const length = (s: string) => [...s.normalize('NFKC')].length;

export const passwordSchema = z
  .string()
  .refine((s) => length(s) >= PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`)
  .refine((s) => length(s) <= PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters.`);

// Sign-in accepts anything up to the maximum (an old password may predate a rule), but never unbounded input.
export const passwordInput = z
  .string()
  .min(1)
  .max(PASSWORD_MAX * 4);

// OWASP Argon2id parameters (m=19 MiB, t=2, p=1); revisit on the real host (SECURITY_ARCHITECTURE §2.3).
const OPTIONS = {
  algorithm: 2 /* Argon2id; the package exports it as an ambient const enum */ as const,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};

export const hashPassword = (password: string) => hash(password.normalize('NFKC'), OPTIONS);

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password.normalize('NFKC'));
  } catch {
    return false;
  }
}

// Verified for unknown emails, so "no such account" takes as long as "wrong password" (no enumeration).
let dummy: Promise<string> | undefined;
export async function burnPasswordCheck(password: string) {
  dummy ??= hashPassword('dummy password for timing equalisation');
  await verifyPassword(await dummy, password);
}

export type BreachCheck = (password: string) => Promise<boolean>;

/**
 * Pwned Passwords range API (k-anonymity): only the first 5 hex characters of the SHA-1 leave the server.
 * Fails open after 3 seconds: an outage of the service must not stop people from signing up.
 */
export function pwnedPasswordsCheck(
  fetchImpl: typeof fetch = fetch,
  onError: (err: unknown) => void = () => {},
): BreachCheck {
  return async (password) => {
    const sha1 = createHash('sha1').update(password.normalize('NFKC')).digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'my-ride-nepal-api' },
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) throw new Error(`pwned passwords answered ${res.status}`);
      const body = await res.text();
      return body.split('\n').some((line) => {
        const [s, count] = line.trim().split(':');
        return s === suffix && Number(count) > 0;
      });
    } catch (err) {
      onError(err);
      return false;
    }
  };
}

export const noBreachCheck: BreachCheck = async () => false;
