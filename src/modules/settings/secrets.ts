import { createHmac } from 'node:crypto';
import { decrypt, encrypt } from '../auth/crypto.js';

// Bind ciphertext to the setting name or record so moving values between rows fails authentication.
function key(master: string, scope: string) {
  return createHmac('sha256', master)
    .update('protected-value:v1:' + scope)
    .digest('hex');
}
export function seal(master: string, scope: string, value: string) {
  return encrypt(value, key(master, scope));
}
export function unseal(master: string, scope: string, value: string) {
  return decrypt(value, key(master, scope));
}
