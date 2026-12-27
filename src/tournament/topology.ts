import type { RabbitMQConfig } from '@golevelup/nestjs-rabbitmq';
import { BET_EVENT_TYPES } from './bet-events.js';

/** The exchange that producers publish to. Everything below it belongs to this service. */
export const BETS_EXCHANGE = 'bets';
/** Shared with the producer: RabbitMQ refuses to redeclare an exchange with other properties. */
export const BETS_EXCHANGE_CONFIG = {
  name: BETS_EXCHANGE,
  type: 'topic',
  options: { durable: true },
};

export const BETS_QUEUE = 'tournament.bets';
export const BETS_RETRY_QUEUE = 'tournament.bets.retry';
export const BETS_DEAD_LETTER_QUEUE = 'tournament.bets.dead';

export const INBOX_EXCHANGE = 'tournament.bets.inbox';
export const RETRY_EXCHANGE = 'tournament.bets.retry';

/**
 * Replicated when RabbitMQ is a cluster, unlike classic queues. A message leaves the queue only once
 * the next one has confirmed it, which needs `reject-publish` as the overflow policy.
 */
export const DURABLE_QUEUE_ARGUMENTS = {
  'x-queue-type': 'quorum',
  'x-overflow': 'reject-publish',
  'x-dead-letter-strategy': 'at-least-once',
};

/**
 *   bets --(bet.settled, bet.rollback)--> inbox --> BETS_QUEUE --nack--> BETS_RETRY_QUEUE
 *                                           ^                                  |
 *                                           '-------- after retryDelayMs ------'
 *
 * A retry re-enters through the private inbox, so other consumers of `bets` never see it twice,
 * and fanout exchanges keep the original routing key, which is the event type.
 * BETS_QUEUE itself is declared by its subscriber, which can then restore it if it disappears.
 */
export const betsTopology = (retryDelayMs: number) =>
  ({
    exchanges: [
      BETS_EXCHANGE_CONFIG,
      { name: INBOX_EXCHANGE, type: 'fanout', options: { durable: true } },
      { name: RETRY_EXCHANGE, type: 'fanout', options: { durable: true } },
    ],
    exchangeBindings: BET_EVENT_TYPES.map((pattern) => ({
      source: BETS_EXCHANGE,
      destination: INBOX_EXCHANGE,
      pattern,
    })),
    queues: [
      {
        name: BETS_RETRY_QUEUE,
        exchange: RETRY_EXCHANGE,
        routingKey: '',
        options: {
          durable: true,
          messageTtl: retryDelayMs,
          deadLetterExchange: INBOX_EXCHANGE,
          arguments: DURABLE_QUEUE_ARGUMENTS,
        },
      },
      {
        name: BETS_DEAD_LETTER_QUEUE,
        options: { durable: true, arguments: { 'x-queue-type': 'quorum' } },
      },
    ],
  }) satisfies Partial<RabbitMQConfig>;
