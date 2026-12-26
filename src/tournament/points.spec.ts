import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { calculatePoints } from './points.js';

const points = (stake: string, winAmount: string, usdRate = '1') =>
  calculatePoints(
    { stake: new Decimal(stake), winAmount: new Decimal(winAmount) },
    new Decimal(usdRate),
  );

describe('calculatePoints', () => {
  it('gives one point per whole USD of the payout', () => {
    expect(points('10', '25')).toBe(25n);
  });

  it('rounds down, so an incomplete dollar earns nothing', () => {
    expect(points('1', '10.99')).toBe(10n);
    expect(points('0.10', '0.99')).toBe(0n);
  });

  it('converts to USD before rounding', () => {
    expect(points('5', '10', '1.08')).toBe(10n);
    expect(points('5', '100', '1.08')).toBe(108n);
    expect(points('100', '1000', '0.0067')).toBe(6n);
  });

  it('gives nothing for a loss, a refund or a partial refund', () => {
    expect(points('10', '0')).toBe(0n);
    expect(points('10', '10')).toBe(0n);
    expect(points('10', '9.99')).toBe(0n);
  });

  it('counts a free bet, which has no stake', () => {
    expect(points('0', '7')).toBe(7n);
  });

  it('is exact where binary floating point is not', () => {
    // 1.1 * 1.1 * 100 is 121.00000000000001 in floats, 0.29 * 100 is 28.999999999999996.
    expect(points('1', '100', '0.29')).toBe(29n);
    expect(points('1', '123456789012345.999999999999999999')).toBe(
      123456789012345n,
    );
    expect(points('1', '999999999999999.999999999999999999', '1.5')).toBe(
      1499999999999999n,
    );
  });
});
