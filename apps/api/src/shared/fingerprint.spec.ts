import { describe, expect, it } from 'vitest';
import { fingerprint } from './fingerprint.js';

describe('fingerprint', () => {
  it('ignores the order of the keys and what is undefined, at any depth', () => {
    expect(fingerprint({ a: 1, b: [{ x: 'u', y: null }], c: undefined })).toBe(fingerprint({ b: [{ y: null, x: 'u' }], a: 1 }));
  });
  it('changes with any value, with the order of a list and with a missing field', () => {
    const base = fingerprint({ lines: [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 2 }] });
    expect(fingerprint({ lines: [{ id: 'a', quantity: 3 }, { id: 'b', quantity: 2 }] })).not.toBe(base);
    expect(fingerprint({ lines: [{ id: 'b', quantity: 2 }, { id: 'a', quantity: 1 }] })).not.toBe(base);
    expect(fingerprint({ lines: [{ id: 'a', quantity: 1 }] })).not.toBe(base);
    expect(fingerprint({ quantity: 1 })).not.toBe(fingerprint({ quantity: '1' }));
  });
});
