import { randomUUID } from 'node:crypto';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Decimal } from 'decimal.js';
import request from 'supertest';
import { expect, inject, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { Leaderboard } from '../src/leaderboard/leaderboard.dto.js';
import { APP_CONFIG, type AppConfig } from '../src/config.js';
import { setupOpenApi } from '../src/openapi.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  BETS_DEAD_LETTER_QUEUE,
  BETS_EXCHANGE,
  BETS_QUEUE,
  BETS_RETRY_QUEUE,
} from '../src/tournament/topology.js';

export const settled = (override: Record<string, unknown> = {}) => ({
  betId: randomUUID(),
  playerId: 'alice',
  currency: 'USD',
  stake: 10,
  winAmount: 25,
  settledAt: '2026-12-26T10:00:00.000Z',
  ...override,
});

/** The running service seen from outside: events go in through RabbitMQ, standings come out through HTTP. */
export class Service {
  private constructor(
    readonly app: INestApplication,
    readonly prisma: PrismaService,
    private readonly amqp: AmqpConnection,
  ) {}

  static async start(override: Partial<AppConfig> = {}): Promise<Service> {
    const config: AppConfig = {
      port: 0,
      databaseUrl: inject('databaseUrl'),
      rabbitmqUrl: inject('rabbitmqUrl'),
      usdRates: new Map([
        ['USD', new Decimal('1')],
        ['EUR', new Decimal('1.08')],
      ]),
      // One message at a time, so that handle() below can rely on the order.
      prefetch: 1,
      retryDelayMs: 100,
      retryLimit: 2,
      reconcileIntervalMs: 3_600_000,
      ...override,
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_CONFIG)
      .useValue(config)
      .compile();
    const app = module.createNestApplication({ logger: false });
    setupOpenApi(app);
    await app.init();
    return new Service(app, app.get(PrismaService), app.get(AmqpConnection));
  }

  stop() {
    return this.app.close();
  }

  async reset() {
    for (const queue of [BETS_QUEUE, BETS_RETRY_QUEUE, BETS_DEAD_LETTER_QUEUE])
      await this.amqp.channel.purgeQueue(queue);
    await this.prisma.bet.deleteMany();
    await this.prisma.playerScore.deleteMany();
  }

  publish(type: string, payload: unknown) {
    return this.amqp.publish(BETS_EXCHANGE, type, payload);
  }

  /** Publishes events in order and returns once all of them were handled. Needs `prefetch: 1`. */
  async handle(...events: [type: string, payload: unknown][]) {
    for (const [type, payload] of events) await this.publish(type, payload);
    const marker = `marker-${randomUUID()}`;
    await this.publish('bet.rollback', { betId: marker });
    await vi.waitFor(
      async () =>
        expect(
          await this.prisma.bet.findUnique({ where: { id: marker } }),
        ).not.toBeNull(),
      { timeout: 10_000, interval: 10 },
    );
  }

  async leaderboard(playerId = 'alice'): Promise<Leaderboard> {
    const response = await request(this.app.getHttpServer())
      .get('/leaderboard')
      .set('X-Player-Id', playerId)
      .expect(200);
    return response.body as Leaderboard;
  }

  /** What a shovel or the management console does: the queue name becomes the routing key. */
  replay(parked: { body: string; headers: Record<string, unknown> }) {
    return this.amqp.publish('', BETS_QUEUE, Buffer.from(parked.body), {
      headers: parked.headers,
    });
  }

  closeChannel() {
    return this.amqp.channel.close();
  }

  disconnectBroker() {
    return this.amqp.close();
  }

  /** Rejects the next transactions, or all of them until the mocks are restored. */
  failDatabase(times = Infinity) {
    const error = new Error('connection refused');
    const transaction = vi.spyOn(this.prisma, '$transaction');
    if (times === Infinity) transaction.mockRejectedValue(error);
    else
      for (let i = 0; i < times; i++) transaction.mockRejectedValueOnce(error);
  }

  /** Fails the next publish that goes directly to the dead letter queue. */
  failNextDeadLetter() {
    const publish = this.amqp.publish.bind(this.amqp);
    let failed = false;
    vi.spyOn(this.amqp, 'publish').mockImplementation(
      (exchange, routingKey, ...rest) => {
        if (failed || routingKey !== BETS_DEAD_LETTER_QUEUE)
          return publish(exchange, routingKey, ...rest);
        failed = true;
        return Promise.reject(new Error('nacked by the broker'));
      },
    );
  }

  deleteWorkQueue() {
    return this.amqp.channel.deleteQueue(BETS_QUEUE);
  }

  async deadLetter() {
    return vi.waitFor(
      async () => {
        const message = await this.amqp.channel.get(BETS_DEAD_LETTER_QUEUE, {
          noAck: true,
        });
        if (!message) throw new Error('The dead letter queue is empty');
        return {
          body: message.content.toString(),
          headers: message.properties.headers ?? {},
        };
      },
      { timeout: 10_000, interval: 25 },
    );
  }
}
