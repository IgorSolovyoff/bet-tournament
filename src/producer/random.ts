import { randomInt, randomUUID } from 'node:crypto';
import { BET_ROLLBACK, BET_SETTLED } from '../tournament/bet-events.js';
import type { OutgoingEvent } from './event.js';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'BRL', 'JPY'];

const chance = (percent: number) => randomInt(100) < percent;

/** `count` bets: about half win, 10% are delivered twice and 10% are rolled back, sometimes too early. */
export function randomEvents(count: number, players: number): OutgoingEvent[] {
  return Array.from({ length: count }).flatMap(() => {
    const stake = randomInt(1, 100);
    const bet = {
      betId: randomUUID(),
      playerId: `player-${randomInt(players) + 1}`,
      currency: CURRENCIES[randomInt(CURRENCIES.length)],
      stake,
      winAmount: chance(50) ? (stake * randomInt(110, 500)) / 100 : 0,
      settledAt: new Date().toISOString(),
    };
    const payload = JSON.stringify(bet);
    const events: OutgoingEvent[] = [{ type: BET_SETTLED, payload }];
    if (chance(10)) events.push({ type: BET_SETTLED, payload });
    if (chance(10))
      events.splice(randomInt(2), 0, { type: BET_ROLLBACK, payload });
    return events;
  });
}
