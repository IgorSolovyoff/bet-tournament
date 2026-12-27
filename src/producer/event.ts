import type { BetEventType } from '../tournament/bet-events.js';

export interface OutgoingEvent {
  type: BetEventType;
  /** Already serialized, so that a producer can send broken JSON on purpose. */
  payload: string;
}
