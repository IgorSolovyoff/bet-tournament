import { setTimeout as delay } from 'node:timers/promises';
import { AmqpConnection, Nack } from '@golevelup/nestjs-rabbitmq';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConsumeMessage } from 'amqplib';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { type EventOutcome, Metrics } from '../metrics/metrics.js';
import {
  BET_ROLLBACK,
  BET_SETTLED,
  betRollbackSchema,
  betSettledSchema,
} from './bet-events.js';
import {
  BETS_DEAD_LETTER_QUEUE,
  BETS_QUEUE,
  DURABLE_QUEUE_ARGUMENTS,
  INBOX_EXCHANGE,
  RETRY_EXCHANGE,
} from './topology.js';
import { TournamentService } from './tournament.service.js';
import { UnprocessableEventError } from './unprocessable-event.error.js';

const EVENT_TYPE_HEADER = 'x-event-type';
// amqplib cannot encode headers above 64 KB, and the reason may quote the event.
const MAX_REASON_LENGTH = 1000;
const STARTUP_WAIT_MS = 5000;

@Injectable()
export class BetEventsConsumer
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(BetEventsConsumer.name);

  constructor(
    private readonly tournament: TournamentService,
    private readonly amqp: AmqpConnection,
    private readonly metrics: Metrics,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Subscribes by hand because @RabbitSubscribe blocks the start until the broker answers, and the
   * leaderboard must come up without it. The subscription completes whenever the broker appears.
   */
  async onApplicationBootstrap(): Promise<void> {
    const subscribed = this.amqp
      .createSubscriber(
        // biome-ignore lint/style/noNonNullAssertion: optional only in the library's types
        (_content, message) => this.onEvent(message!),
        {
          queue: BETS_QUEUE,
          exchange: INBOX_EXCHANGE,
          routingKey: '',
          queueOptions: {
            durable: true,
            deadLetterExchange: RETRY_EXCHANGE,
            arguments: DURABLE_QUEUE_ARGUMENTS,
          },
          // Not parsed here: broken JSON must be parked like any other bad event.
          deserializer: (content) => content,
        },
        this.onEvent.name,
      )
      .then(() => true);
    const ready = await Promise.race([
      subscribed,
      delay(STARTUP_WAIT_MS, false, { ref: false }),
    ]);
    if (!ready)
      this.logger.warn('Starting without RabbitMQ, points will catch up later');
  }

  private async onEvent(message: ConsumeMessage): Promise<Nack | undefined> {
    const type = eventType(message);
    const startedAt = performance.now();
    const outcome = await this.handle(type, message);
    this.metrics.recordEvent(
      type,
      outcome,
      (performance.now() - startedAt) / 1000,
    );
    return outcome === 'retried' ? new Nack() : undefined;
  }

  /** Stops consuming and waits for the events in progress while the database is still connected. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.amqp.close();
  }

  private async handle(
    type: string,
    message: ConsumeMessage,
  ): Promise<EventOutcome> {
    try {
      await this.apply(type, message.content);
      return 'processed';
    } catch (error) {
      const attempts = previousRejections(message) + 1;
      const reason = error instanceof Error ? error.message : String(error);
      if (
        !(error instanceof UnprocessableEventError) &&
        attempts <= this.config.retryLimit
      ) {
        this.logger.warn(`${type} failed, attempt ${attempts}: ${reason}`);
        return 'retried';
      }
      this.logger.error(
        `${type} given up after ${attempts} attempt(s): ${reason}`,
      );
      return this.park(message.content, {
        [EVENT_TYPE_HEADER]: type,
        'x-error': reason.slice(0, MAX_REASON_LENGTH),
        'x-attempts': attempts,
      });
    }
  }

  private apply(type: string, content: Buffer): Promise<void> {
    switch (type) {
      case BET_SETTLED:
        return this.tournament.settle(parse(betSettledSchema, content));
      case BET_ROLLBACK:
        return this.tournament.rollback(parse(betRollbackSchema, content));
      default:
        throw new UnprocessableEventError(`Unknown event type "${type}"`);
    }
  }

  /**
   * Waits for the broker's confirm, so the original is acknowledged only once the copy is safe.
   * Without it the original takes another round through the retry queue.
   */
  private async park(
    content: Buffer,
    headers: Record<string, unknown>,
  ): Promise<EventOutcome> {
    try {
      await this.amqp.publish('', BETS_DEAD_LETTER_QUEUE, content, {
        persistent: true,
        headers,
      });
      return 'parked';
    } catch (error) {
      this.logger.error(`Parking failed, will retry: ${String(error)}`);
      return 'retried';
    }
  }
}

function parse<T>(schema: z.ZodType<T>, content: Buffer): T {
  let json: unknown;
  try {
    json = JSON.parse(content.toString());
  } catch (error) {
    throw new UnprocessableEventError(`Invalid JSON: ${String(error)}`);
  }
  const result = schema.safeParse(json);
  if (!result.success)
    throw new UnprocessableEventError(z.prettifyError(result.error));
  return result.data;
}

/** A parked event that is moved back by queue name has lost its routing key, the header still has it. */
function eventType({ fields, properties }: ConsumeMessage): string {
  const parkedType: unknown = properties.headers?.[EVENT_TYPE_HEADER];
  return typeof parkedType === 'string'
    ? parkedType.slice(0, 255)
    : fields.routingKey;
}

/** RabbitMQ counts in `x-death` how many times each queue has rejected the message. */
function previousRejections({ properties }: ConsumeMessage): number {
  return (
    properties.headers?.['x-death']?.find(
      ({ queue, reason }) => queue === BETS_QUEUE && reason === 'rejected',
    )?.count ?? 0
  );
}
