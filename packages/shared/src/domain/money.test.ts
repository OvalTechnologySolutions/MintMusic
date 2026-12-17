import { describe, expect, it } from 'vitest';
import { formatUsdMicros } from './commerce.js';

describe('microdollar display', () => {
  it('rounds to cents without losing precision on large balances', () => {
    expect(formatUsdMicros('212500')).toBe('$0.21');
    expect(formatUsdMicros('-37500')).toBe('-$0.04');
    expect(formatUsdMicros('9007199254740993000000')).toBe('$9007199254740993.00');
    expect(formatUsdMicros('1')).toBe('$0.00');
    expect(formatUsdMicros('-4999')).toBe('$0.00');
    expect(formatUsdMicros('-5000')).toBe('-$0.01');
    expect(formatUsdMicros('995000')).toBe('$1.00');
  });
});
