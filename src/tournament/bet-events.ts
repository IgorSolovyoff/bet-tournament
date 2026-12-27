import { z } from 'zod';
import { decimalSchema } from '../decimal.schema.js';
import { idSchema } from '../id.schema.js';

export const BET_SETTLED = 'bet.settled';
export const BET_ROLLBACK = 'bet.rollback';
export const BET_EVENT_TYPES = [BET_SETTLED, BET_ROLLBACK] as const;
export type BetEventType = (typeof BET_EVENT_TYPES)[number];

export const betSettledSchema = z.object({
  betId: idSchema,
  playerId: idSchema,
  currency: z.string().trim().min(1).max(16),
  /** Major units of `currency`: 25.5 is 25 dollars 50 cents. */
  stake: decimalSchema,
  /** Total payout, the returned stake included. */
  winAmount: decimalSchema,
  settledAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .refine((date) => date.getTime() >= 0, 'Expected a date after 1970'),
});

/** The assignment gives one schema for both events. Only `betId` matters for a rollback. */
export const betRollbackSchema = z.object({ betId: idSchema });

export type BetSettled = z.output<typeof betSettledSchema>;
export type BetRollback = z.output<typeof betRollbackSchema>;
