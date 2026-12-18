import { expect, it, vi } from 'vitest';
import { signPreview, validPreview } from '../src/modules/settings/maintenance.js';

it('binds preview access to the current revision and expires after ten minutes', () => {
  vi.useFakeTimers();
  try {
    const token = signPreview('key', 'first');
    expect(validPreview('key', 'first', token)).toBe(true);
    expect(validPreview('key', 'second', token)).toBe(false);
    expect(validPreview('key', 'first', token.replace(/\d{13}/, String(Date.now() + 900000)))).toBe(false);
    vi.advanceTimersByTime(600000);
    expect(validPreview('key', 'first', token)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
