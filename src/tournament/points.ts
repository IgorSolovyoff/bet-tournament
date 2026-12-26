import { Decimal } from 'decimal.js';

// decimal.js keeps 20 significant digits by default, fewer than amount * rate can need.
const ExactDecimal = Decimal.clone({
  precision: 80,
  rounding: Decimal.ROUND_DOWN,
});

/**
 * One point per whole USD of the payout. Only a win counts: a refund (`winAmount` equal to
 * `stake`) or a partial refund returns the player's own money and earns nothing.
 */
export function calculatePoints(
  bet: { stake: Decimal; winAmount: Decimal },
  usdRate: Decimal,
): bigint {
  if (bet.winAmount.lte(bet.stake)) return 0n;
  return BigInt(ExactDecimal.mul(bet.winAmount, usdRate).floor().toFixed());
}
