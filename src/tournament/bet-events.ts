import { z } from 'zod';
import { decimalSchema } from '../decimal.schema.js';

export const BET_SETTLED = 'bet.settled';
export const BET_ROLLBACK = 'bet.rollback';

const id = z.string().trim().min(1).max(128);

export const betSettledSchema = z.object({
  betId: id,
  playerId: id,
  currency: z.string().trim().min(1),
  /** Major units of `currency`: 25.5 is 25 dollars 50 cents. */
  stake: decimalSchema,
  /** Total payout, the returned stake included. */
  winAmount: decimalSchema,
  settledAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
});

/** The assignment gives one schema for both events. Only `betId` matters for a rollback. */
export const betRollbackSchema = z.object({ betId: id });

export type BetSettled = z.output<typeof betSettledSchema>;
export type BetRollback = z.output<typeof betRollbackSchema>;
