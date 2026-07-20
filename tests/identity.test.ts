import { describe, expect, it } from 'vitest';
import { fingerprintSource, workIdFromUrl } from '../src/core/identity';

describe('AO3 work identity', () => {
  it('uses the numeric work id across canonical and chapter URLs', () => {
    expect(workIdFromUrl('https://archiveofourown.org/works/12345')).toBe('12345');
    expect(workIdFromUrl('https://archiveofourown.org/works/12345/chapters/67890?view_adult=true')).toBe('12345');
    expect(workIdFromUrl('https://archiveofourown.org/users/example')).toBeNull();
  });

  it('creates the same fingerprint for insignificant whitespace changes', async () => {
    const first = await fingerprintSource(['One paragraph.\n\nSecond paragraph.']);
    const second = await fingerprintSource(['One paragraph.  \n Second paragraph.']);

    expect(first).toBe(second);
  });
});
