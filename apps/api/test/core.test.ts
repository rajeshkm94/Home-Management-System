import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/core/events.js';
import { addDaysIso, formatInr, fyOf, isoDateInIndia, parseFy, fyMonthIndex } from '../src/core/fy.js';

describe('India dates', () => {
  it('uses the India calendar date, not UTC, just after midnight IST', () => {
    // 18 Dec 18:37 UTC = 19 Dec 00:07 IST (the case that showed "(31d)" instead of "(30d)")
    expect(isoDateInIndia(new Date('2026-12-18T18:37:00Z'))).toBe('2026-12-19');
    expect(isoDateInIndia(new Date('2026-12-18T18:29:00Z'))).toBe('2026-12-18');   // 23:59 IST
    expect(isoDateInIndia(new Date('2027-03-31T18:30:00Z'))).toBe('2027-04-01');   // new financial year in India
  });
  it('adds calendar days across month and year ends', () => {
    expect(addDaysIso('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29');
  });
});

describe('event bus', () => {
  it('delivers, supports wildcards, isolates handler errors', () => {
    const errors: unknown[] = []; const bus = new EventBus((e) => errors.push(e));
    const got: string[] = [];
    bus.on('bill.uploaded', (p) => { got.push(`exact:${(p as { id: number }).id}`); });
    bus.on('bill.*', (_p, e) => { got.push(`glob:${e}`); });
    bus.on('*', () => { throw new Error('boom'); });
    bus.publish('bill.uploaded', { id: 1 });
    expect(got).toEqual(['exact:1', 'glob:bill.uploaded']);
    expect(errors).toHaveLength(1);
  });
});
describe('INR / FY', () => {
  it('formats lakh/crore grouping', () => {
    expect(formatInr(1234567.5)).toBe('₹12,34,567.50');
    expect(formatInr(999)).toBe('₹999.00');
    expect(formatInr(-100000, { decimals: 0 })).toBe('-₹1,00,000');
    expect(formatInr(12345678, { symbol: false, decimals: 0 })).toBe('1,23,45,678');
  });
  it('financial year runs April-March', () => {
    expect(fyOf('2026-03-31').label).toBe('2025-26');
    expect(fyOf('2026-04-01')).toMatchObject({ label: '2026-27', start: '2026-04-01', end: '2027-03-31' });
    expect(parseFy('2025-26').end).toBe('2026-03-31');
    expect(fyMonthIndex('2026-04-10')).toBe(1); expect(fyMonthIndex('2027-03-10')).toBe(12);
  });
});
