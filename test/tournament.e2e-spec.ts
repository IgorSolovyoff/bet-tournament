import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Service, settled } from './harness.js';

let service: Service;
beforeAll(async () => {
  service = await Service.start();
});
afterAll(() => service.stop());
beforeEach(() => service.reset());

describe('scoring', () => {
  it('awards whole USD of a winning payout and adds bets up', async () => {
    await service.handle(
      ['bet.settled', settled({ winAmount: 25.99 })],
      ['bet.settled', settled({ winAmount: '100', currency: 'EUR' })],
    );
    expect(await service.leaderboard('alice')).toEqual({
      top: [{ rank: 1, playerId: 'alice', points: 133 }],
      player: { rank: 1, playerId: 'alice', points: 133 },
    });
  });

  it('awards nothing for a loss or a refund', async () => {
    await service.handle(
      ['bet.settled', settled({ winAmount: 0 })],
      ['bet.settled', settled({ stake: 10, winAmount: 10 })],
    );
    expect(await service.leaderboard('alice')).toEqual({
      top: [],
      player: { rank: null, playerId: 'alice', points: 0 },
    });
  });

  it('counts a bet once, and the first version wins', async () => {
    const bet = settled({ winAmount: 25 });
    await service.handle(
      ['bet.settled', bet],
      ['bet.settled', bet],
      ['bet.settled', { ...bet, winAmount: 9000 }],
      ['bet.settled', { ...bet, playerId: 'mallory' }],
    );
    expect((await service.leaderboard()).top).toEqual([
      { rank: 1, playerId: 'alice', points: 25 },
    ]);
  });

  it('parks another version of a counted bet for a person to look at', async () => {
    const bet = settled({ winAmount: 25 });
    await service.handle(
      ['bet.settled', bet],
      ['bet.settled', { ...bet, winAmount: 9000 }],
    );
    const { body, headers } = await service.deadLetter();
    expect(JSON.parse(body).winAmount).toBe(9000);
    expect(headers['x-error']).toMatch(/differs/);
  });
});

describe('rollback', () => {
  it('takes back exactly what the bet earned, once', async () => {
    const cancelled = settled({ winAmount: 40 });
    await service.handle(
      ['bet.settled', settled({ winAmount: 25 })],
      ['bet.settled', cancelled],
      ['bet.rollback', cancelled],
      ['bet.rollback', { betId: cancelled.betId }],
    );
    expect((await service.leaderboard()).player.points).toBe(25);
  });

  it('removes a player with no points left from the top', async () => {
    const bet = settled();
    await service.handle(['bet.settled', bet], ['bet.rollback', bet]);
    expect(await service.leaderboard()).toEqual({
      top: [],
      player: { rank: null, playerId: 'alice', points: 0 },
    });
  });

  it('is final even when it arrives before the settlement', async () => {
    const bet = settled();
    await service.handle(
      ['bet.rollback', { betId: bet.betId }],
      ['bet.settled', bet],
      ['bet.settled', bet],
    );
    expect((await service.leaderboard()).player.points).toBe(0);
  });
});

describe('ranking', () => {
  const at = (minute: number) =>
    `2026-12-26T10:${String(minute).padStart(2, '0')}:00.000Z`;

  it('puts whoever reached the same total earlier first, whatever the delivery order', async () => {
    await service.handle(
      ['bet.settled', settled({ playerId: 'late', settledAt: at(30) })],
      ['bet.settled', settled({ playerId: 'early', settledAt: at(5) })],
      [
        'bet.settled',
        settled({ playerId: 'best', winAmount: 26, settledAt: at(50) }),
      ],
    );
    const { top, player } = await service.leaderboard('late');
    expect(top.map((row) => row.playerId)).toEqual(['best', 'early', 'late']);
    expect(player.rank).toBe(3);
  });

  it('ignores losses, refunds and cancelled bets when dating a total', async () => {
    const cancelled = settled({ playerId: 'a', settledAt: at(40) });
    await service.handle(
      ['bet.settled', settled({ playerId: 'a', settledAt: at(1) })],
      [
        'bet.settled',
        settled({ playerId: 'a', winAmount: 0, settledAt: at(45) }),
      ],
      ['bet.settled', cancelled],
      ['bet.settled', settled({ playerId: 'b', settledAt: at(2) })],
      ['bet.rollback', cancelled],
    );
    const { top } = await service.leaderboard('a');
    expect(top.map((row) => row.playerId)).toEqual(['a', 'b']);
  });

  it('falls back to playerId when total and time are equal', async () => {
    await service.handle(
      ['bet.settled', settled({ playerId: 'b' })],
      ['bet.settled', settled({ playerId: 'a' })],
    );
    const { top, player } = await service.leaderboard('b');
    expect(top.map((row) => row.playerId)).toEqual(['a', 'b']);
    expect(player.rank).toBe(2);
  });

  it('returns 100 rows and still ranks a player outside of them', async () => {
    const wins = Array.from({ length: 103 }, (_, i) => {
      const event = settled({ playerId: `p${i + 1}`, winAmount: 1000 - i });
      return ['bet.settled', event] as [string, unknown];
    });
    await service.handle(...wins);
    const { top, player } = await service.leaderboard('p102');
    expect(top).toHaveLength(100);
    expect(top[0]).toEqual({ rank: 1, playerId: 'p1', points: 1000 });
    expect(top[99]).toEqual({ rank: 100, playerId: 'p100', points: 901 });
    expect(player).toEqual({ rank: 102, playerId: 'p102', points: 899 });
  });
});

describe('X-Player-Id', () => {
  it('finds a player whose id is not ASCII', async () => {
    await service.handle(['bet.settled', settled({ playerId: 'Игорь' })]);
    // HTTP clients such as curl send the UTF-8 bytes; Node represents header bytes as latin1.
    const header = Buffer.from('Игорь').toString('latin1');
    expect((await service.leaderboard(header)).player).toEqual({
      rank: 1,
      playerId: 'Игорь',
      points: 25,
    });
  });

  it.each([undefined, '', '   ', 'x'.repeat(129)])(
    'answers 400 when the header is %j',
    async (value) => {
      const call = request(service.app.getHttpServer()).get('/leaderboard');
      if (value !== undefined) call.set('X-Player-Id', value);
      const { body } = await call.expect(400);
      expect(body.message).toContain('X-Player-Id');
    },
  );
});
