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

describe('metrics', () => {
  it('counts events by type and outcome', async () => {
    const transaction = vi.spyOn(service.prisma, '$transaction');
    transaction.mockRejectedValueOnce(new Error('connection refused'));
    await service.publish('bet.settled', settled());
    await vi.waitFor(async () =>
      expect((await service.leaderboard()).player.points).toBe(25),
    );
    await service.handle(['bet.settled', settled({ currency: 'XXX' })]);

    const { text } = await get('/metrics').expect(200);
    const count = (type: string, outcome: string) =>
      `bet_events_total{type="${type}",outcome="${outcome}"} 1`;
    expect(text).toContain(count('bet.settled', 'retried'));
    expect(text).toContain(count('bet.settled', 'processed'));
    expect(text).toContain(count('bet.settled', 'parked'));
    expect(text).toContain('bet_event_duration_seconds_bucket');
  });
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
