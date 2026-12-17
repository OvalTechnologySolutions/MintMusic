import { afterEach, describe, expect, it, vi } from 'vitest';
import { allocate, micros } from '../lib/money.js';
import { loadEnv } from '../config/env.js';
import { nextAnniversary } from '../services/supporter.js';
import { demoWav } from '../lib/storage/demo.js';
import { receiptHash, renderReceipt } from '../services/license-receipt.js';

afterEach(() => vi.unstubAllEnvs());
describe('alpha financial rules', () => {
  it('settles 600 quarter-dollar purchases without losing fractions of a cent', () => {
    expect(micros(25) * 85n / 100n * 600n).toBe(127500000n);
    expect(() => micros(0.25)).toThrow();
  });
  it('distributes all rounding residue by stable beneficiary ID', () => {
    const weights = ['charlie','bravo','alpha'].map(id => ({ id, weight: 1n }));
    expect(allocate(100n, weights)).toEqual([{ id: 'alpha', amount: 34n }, { id: 'bravo', amount: 33n }, { id: 'charlie', amount: 33n }]);
    expect(allocate(4193000n, weights).reduce((sum, part) => sum + part.amount, 0n)).toBe(4193000n);
  });
  it('retains the original UTC anniversary through February', () => {
    const february = nextAnniversary(new Date('2028-01-31T17:05:00Z'), 31);
    expect(february.toISOString()).toBe('2028-02-29T17:05:00.000Z');
    expect(nextAnniversary(february, 31).toISOString()).toBe('2028-03-31T17:05:00.000Z');
  });
  it('serves exactly the selected PCM samples', () => {
    const full = demoWav('asset', 0, 30000);
    const preview = demoWav('asset', 5000, 20000);
    expect(preview.length).toBe(640044);
    expect(preview.subarray(44).equals(full.subarray(160044, 800044))).toBe(true);
  });
  it('rejects tampered receipt data', () => {
    const record = { notice: 'demo', licenseCode: 'code', issuedAt: '2026', title: 'title', creatorId: 'creator', tier: 'creator', grant: 'grant',
      licenseeName: 'buyer', projectName: 'project', intendedUse: 'web', termsVersion: 'alpha-1', rightsVersion: 'alpha-1', priceCents: 3500,
      currency: 'usd', environment: 'sandbox', transactionId: 'tx', artistMicros: '28000000', platformMicros: '7000000' };
    expect(() => renderReceipt({ ...record, title: 'changed' }, receiptHash(record))).toThrow('integrity');
    const pdf = renderReceipt(record, receiptHash(record)).toString('ascii');
    expect(pdf).toContain('Total: $35.00');
    expect(pdf).toContain('Artist: $28.00');
    expect(pdf).toContain('Platform: $7.00');
  });
  it('never treats false or missing live credentials as sandbox opt-in', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('INTERNAL_API_SECRET', 'test-only-strong-internal-secret-value');
    vi.stubEnv('ALPHA_SANDBOX_MODE', 'false');
    expect(loadEnv().ALPHA_SANDBOX_MODE).toBe(false);
    vi.stubEnv('ALPHA_SANDBOX_MODE', 'true');
    vi.stubEnv('ALPHA_LIVE_PAYMENTS_ENABLED', 'true');
    expect(() => loadEnv()).toThrow('live services');
  });
});
