import { describe, expect, it } from 'vitest';
import { betRollbackSchema, betSettledSchema } from './bet-events.js';

const settled = {
  betId: 'b1',
  playerId: 'p1',
  currency: 'USD',
  stake: 10,
  winAmount: 25.5,
  settledAt: '2026-12-26T10:00:00.000Z',
};

describe('bet.settled schema', () => {
  it('reads amounts from numbers and from decimal strings', () => {
    expect(betSettledSchema.parse(settled).winAmount.toFixed()).toBe('25.5');
    expect(
      betSettledSchema
        .parse({ ...settled, winAmount: '25.50' })
        .winAmount.toFixed(),
    ).toBe('25.5');
    expect(
      betSettledSchema.parse({ ...settled, stake: 1e-7 }).stake.toFixed(),
    ).toBe('0.0000001');
  });

  it('reads settledAt with any UTC offset', () => {
    expect(
      betSettledSchema.parse({
        ...settled,
        settledAt: '2026-12-26T12:00:00+02:00',
      }).settledAt,
    ).toEqual(new Date('2026-12-26T10:00:00Z'));
  });

  it.each([
    ['negative amount', { winAmount: -1 }],
    ['non-numeric amount', { winAmount: 'ten' }],
    ['hexadecimal amount', { winAmount: '0x10' }],
    ['empty amount', { winAmount: '' }],
    ['null amount', { winAmount: null }],
    ['infinite amount', { winAmount: 'Infinity' }],
    ['more digits than the ledger can store', { winAmount: '1'.repeat(16) }],
    [
      'more decimals than the ledger can store',
      { stake: `0.${'1'.repeat(19)}` },
    ],
    ['blank betId', { betId: ' ' }],
    ['numeric playerId', { playerId: 42 }],
    ['settledAt without an offset', { settledAt: '2026-12-26T10:00:00' }],
    ['a NUL character, which PostgreSQL cannot store', { betId: 'a\u0000b' }],
    ['settledAt before 1970', { settledAt: '0000-01-01T00:00:00Z' }],
    ['an endless currency', { currency: 'X'.repeat(17) }],
    ['missing currency', { currency: undefined }],
  ])('rejects %s', (_name, override) => {
    expect(
      betSettledSchema.safeParse({ ...settled, ...override }).success,
    ).toBe(false);
  });
});

describe('bet.rollback schema', () => {
  it('needs only betId and tolerates the full event', () => {
    expect(betRollbackSchema.parse({ betId: 'b1' })).toEqual({ betId: 'b1' });
    expect(betRollbackSchema.parse(settled)).toEqual({ betId: 'b1' });
  });

  it('rejects an event without betId', () => {
    expect(betRollbackSchema.safeParse({ playerId: 'p1' }).success).toBe(false);
  });
});
