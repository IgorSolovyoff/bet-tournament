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

describe('events that can never be processed', () => {
  it.each([
    ['broken JSON', 'bet.settled', Buffer.from('{"betId":'), /JSON/],
    [
      'an invalid field',
      'bet.settled',
      settled({ winAmount: -5 }),
      /winAmount/,
    ],
    ['an unknown currency', 'bet.settled', settled({ currency: 'XXX' }), /XXX/],
    ['a rollback without betId', 'bet.rollback', { playerId: 'a' }, /betId/],
  ])(
    'parks %s with the reason and moves on',
    async (_name, type, payload, reason) => {
      await service.handle([type, payload], ['bet.settled', settled()]);

      const { body, headers } = await service.deadLetter();
      expect(body).toBe(
        Buffer.isBuffer(payload) ? payload.toString() : JSON.stringify(payload),
      );
      expect(headers['x-event-type']).toBe(type);
      expect(headers['x-error']).toMatch(reason);
      expect((await service.leaderboard()).player.points).toBe(25);
    },
  );
});

describe('temporary failures', () => {
  it('retries until the database is back', async () => {
    vi.spyOn(service.prisma, '$transaction')
      .mockRejectedValueOnce(new Error('connection refused'))
      .mockRejectedValueOnce(new Error('connection refused'));

    await service.publish('bet.settled', settled());

    await vi.waitFor(
      async () => expect((await service.leaderboard()).player.points).toBe(25),
      { timeout: 10_000 },
    );
  });

  it('parks the event once the retry limit is spent', async () => {
    vi.spyOn(service.prisma, '$transaction').mockRejectedValue(
      new Error('connection refused'),
    );
    const bet = settled();

    await service.publish('bet.settled', bet);

    const { body, headers } = await service.deadLetter();
    expect(JSON.parse(body)).toEqual(bet);
    expect(headers['x-error']).toContain('connection refused');
    // The first attempt plus two retries.
    expect(headers['x-attempts']).toBe(3);
  });
});
