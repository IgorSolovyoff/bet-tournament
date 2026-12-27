import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Service, settled } from './harness.js';

let service: Service;
beforeEach(async () => {
  service = await Service.start();
  await service.reset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await service.stop();
});
const get = (path: string) => request(service.app.getHttpServer()).get(path);

describe('health', () => {
  it('is alive and ready while the database and the broker are up', async () => {
    await get('/health/live').expect(200);
    const { body } = await get('/health/ready').expect(200);
    expect(body.status).toBe('ok');
    expect(Object.keys(body.details).sort()).toEqual(['database', 'rabbitmq']);
  });

  it('is alive but not ready without the database', async () => {
    vi.spyOn(service.prisma, '$queryRawUnsafe').mockRejectedValue(
      new Error('connection refused'),
    );
    await get('/health/live').expect(200);
    const { body } = await get('/health/ready').expect(503);
    expect(body.error.database.status).toBe('down');
  });

  it('keeps serving the leaderboard without the broker, but reports it', async () => {
    await service.disconnectBroker();
    const { body } = await get('/health/ready').expect(200);
    expect(body.status).toBe('degraded');
    expect(body.details.rabbitmq.status).toBe('degraded');
  });
});

it('reports a lost consumer even while the connection is open', async () => {
  await service.closeChannel();
  await vi.waitFor(async () => {
    const { body } = await get('/health/ready').expect(200);
    expect(body.details.rabbitmq).toMatchObject({
      status: 'degraded',
      message: 'No consumer',
    });
  });
});

it('starts without the broker, so a deploy during its outage keeps the leaderboard up', async () => {
  await service.stop();
  service = await Service.start({ rabbitmqUrl: 'amqp://127.0.0.1:1' });

  expect((await service.leaderboard()).top).toEqual([]);
  const { body } = await get('/health/ready').expect(200);
  expect(body.status).toBe('degraded');
});

describe('metrics', () => {
  it('counts events by type and outcome', async () => {
    const text = async () => (await get('/metrics').expect(200)).text;
    const count = (type: string, outcome: string, value: number) =>
      `bet_events_total{type="${type}",outcome="${outcome}"} ${value}`;
    expect(await text()).toContain(count('bet.settled', 'parked', 0));

    service.failDatabase(1);
    await service.publish('bet.settled', settled());
    // Nothing else may use the database before the consumer has met the failure.
    await vi.waitFor(async () =>
      expect(await text()).toContain(count('bet.settled', 'processed', 1)),
    );
    await service.handle(
      ['bet.settled', settled({ currency: 'XXX' })],
      ['bet.settled', settled()],
    );

    expect(await text()).toContain(count('bet.settled', 'retried', 1));
    expect(await text()).toContain(count('bet.settled', 'parked', 1));
    expect(await text()).toContain('bet_event_duration_seconds_bucket');
  });

  it('counts an event that could not be parked as retried, then parks it', async () => {
    service.failNextDeadLetter();
    await service.publish('bet.settled', settled({ currency: 'XXX' }));
    await service.deadLetter();
    await vi.waitFor(async () => {
      const { text } = await get('/metrics');
      expect(text).toMatch(/type="bet.settled",outcome="retried"} 1\n/);
      expect(text).toMatch(/type="bet.settled",outcome="parked"} 1\n/);
    });
  });
});

it('reports players whose total no longer matches the ledger', async () => {
  await service.stop();
  service = await Service.start({ reconcileIntervalMs: 50 });
  const drifted = (count: number) =>
    vi.waitFor(async () =>
      expect((await get('/metrics')).text).toContain(
        `tournament_drifted_players ${count}\n`,
      ),
    );
  const setPoints = (points: bigint) =>
    service.prisma.playerScore.update({
      where: { playerId: 'alice' },
      data: { points },
    });
  const cancelled = settled({ playerId: 'bob' });
  await service.handle(
    ['bet.settled', settled()],
    ['bet.settled', cancelled],
    ['bet.rollback', cancelled],
  );
  await drifted(0);

  await setPoints(26n);
  await drifted(1);

  await setPoints(25n);
  await drifted(0);
});

describe('OpenAPI', () => {
  it('describes the leaderboard with its header and its response', async () => {
    const { body } = await get('/docs-json').expect(200);
    const operation = body.paths['/leaderboard'].get;
    expect(operation.parameters).toMatchObject([
      { name: 'X-Player-Id', in: 'header', required: true },
    ]);
    expect(Object.keys(operation.responses).sort()).toEqual(['200', '400']);
    expect(body.components.schemas.Standing.properties.rank).toMatchObject({
      type: 'integer',
      nullable: true,
    });
    expect(Object.keys(body.paths)).not.toContain('/metrics');
  });
});
