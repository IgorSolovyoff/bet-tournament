import type { BET_ROLLBACK, BET_SETTLED } from '../tournament/bet-events.js';

export interface OutgoingEvent {
  type: typeof BET_SETTLED | typeof BET_ROLLBACK;
  /** Already serialized, so that a producer can send broken JSON on purpose. */
  payload: string;
}
