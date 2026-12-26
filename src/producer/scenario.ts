import { BET_ROLLBACK, BET_SETTLED } from '../tournament/bet-events.js';
import type { OutgoingEvent } from './event.js';

const bet = (
  betId: string,
  playerId: string,
  winAmount: number | string,
  minute: number,
  currency = 'USD',
) => ({
  betId: `scenario-${betId}`,
  playerId,
  currency,
  stake: 10,
  winAmount,
  settledAt: `2026-01-01T12:${String(minute).padStart(2, '0')}:00.000Z`,
});

const settled = (payload: object): OutgoingEvent => ({
  type: BET_SETTLED,
  payload: JSON.stringify(payload),
});
const rollback = (payload: object): OutgoingEvent => ({
  type: BET_ROLLBACK,
  payload: JSON.stringify(payload),
});

const aliceWin = bet('alice-1', 'alice', 100.99, 1);
const bobCancelled = bet('bob-2', 'bob', 500, 3);
const daveCancelledEarly = bet('dave-1', 'dave', 900, 4);

/** Bet ids are fixed, so a second run changes nothing in the standings. */
export const scenario: { events: OutgoingEvent[]; expectation: string } = {
  events: [
    settled(aliceWin),
    settled(aliceWin), // delivered twice
    settled(bet('alice-2', 'alice', 10, 2)), // refund
    settled(bet('bob-1', 'bob', '100.00', 5, 'EUR')),
    settled(bobCancelled),
    rollback(bobCancelled),
    settled(bet('carol-1', 'carol', 100, 0)), // same total as alice, one minute earlier
    rollback({ betId: daveCancelledEarly.betId }), // ahead of its settlement
    settled(daveCancelledEarly),
    settled(bet('erin-1', 'erin', 0, 6)), // loss
    settled(bet('frank-1', 'frank', 50, 7, 'XXX')), // unknown currency
    { type: BET_SETTLED, payload: '{"betId": "scenario-broken' },
  ],
  expectation: `
Expected on an empty database:
  1. bob    108   100 EUR at 1.08; the 500 USD bet was rolled back
  2. carol  100   same total as alice, reached earlier
  3. alice  100   100.99 rounded down; the duplicate and the refund earn nothing
  -  dave     0   the rollback came before the settlement
  -  erin     0   lost bet
Two events, the unknown currency and the broken JSON, are in the queue "tournament.bets.dead".`,
};
