import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Service, settled } from './harness.js';

let service: Service;
beforeAll(async () => {
  service = await Service.start({ prefetch: 30 });
});
beforeEach(() => service.reset());
afterAll(() => service.stop());

const shuffle = <T>(items: T[]) =>
  items
    .map((item) => ({ item, key: Math.random() }))
    .sort((a, b) => a.key - b.key)
    .map(({ item }) => item);

it('converges to the same standings for any order, duplication and parallelism', async () => {
  const start = Date.parse('2026-12-26T10:00:00.000Z');
  const events: [string, unknown][] = [];
  const expected = new Map<string, { points: number; lastScoredAt: number }>();

  for (let i = 0; i < 400; i++) {
    const playerId = `p${i % 5}`;
    const winAmount = 11 + (i % 37);
    const settledAt = start + i * 1000;
    const bet = settled({
      playerId,
      winAmount,
      settledAt: new Date(settledAt).toISOString(),
    });
    events.push(['bet.settled', bet], ['bet.settled', bet]);
    if (i % 3 === 0) {
      events.push(['bet.rollback', bet], ['bet.rollback', bet]);
      continue;
    }
    const total = expected.get(playerId);
    expected.set(playerId, {
      points: (total?.points ?? 0) + winAmount,
      lastScoredAt: settledAt,
    });
  }
  const standings = [...expected]
    .sort(
      ([, a], [, b]) => b.points - a.points || a.lastScoredAt - b.lastScoredAt,
    )
    .map(([playerId, { points }], i) => ({ rank: i + 1, playerId, points }));

  await Promise.all(
    shuffle(events).map(([type, payload]) => service.publish(type, payload)),
  );

  await vi.waitFor(
    async () => {
      expect(await service.prisma.bet.count()).toBe(400);
      expect(
        await service.prisma.bet.count({
          where: { rolledBackAt: { not: null } },
        }),
      ).toBe(134);
      expect((await service.leaderboard('p0')).top).toEqual(standings);
    },
    { timeout: 15_000, interval: 100 },
  );
  const stored = await service.prisma.playerScore.findMany();
  for (const row of stored)
    expect(row.lastScoredAt?.getTime()).toBe(
      expected.get(row.playerId)?.lastScoredAt,
    );
});

it('dates a total correctly when a rollback races with a newer win of the same player', async () => {
  const at = (hour: number) => `2026-12-26T${hour}:00:00.000Z`;
  const races = Array.from({ length: 200 }, (_, i) => {
    const playerId = `p${i}`;
    return {
      cancelled: settled({ playerId, settledAt: at(10) }),
      newer: settled({ playerId, settledAt: at(11) }),
    };
  });
  for (const { cancelled } of races)
    await service.publish('bet.settled', cancelled);
  await vi.waitFor(
    async () => expect(await service.prisma.bet.count()).toBe(races.length),
    { timeout: 15_000 },
  );

  await Promise.all(
    races.flatMap(({ cancelled, newer }) => [
      service.publish('bet.rollback', cancelled),
      service.publish('bet.settled', newer),
    ]),
  );

  await vi.waitFor(
    async () =>
      expect(
        await service.prisma.playerScore.count({
          where: { points: 25, lastScoredAt: at(11) },
        }),
      ).toBe(races.length),
    { timeout: 5_000 },
  );
});
