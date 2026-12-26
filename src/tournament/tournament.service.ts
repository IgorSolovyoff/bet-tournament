import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BetRollback, BetSettled } from './bet-events.js';
import { calculatePoints } from './points.js';
import { UnprocessableEventError } from './unprocessable-event.error.js';

/**
 * Applies bet events to the ledger and to the players' totals.
 *
 * Both operations are idempotent and commute: any order, repetition or parallelism of the same
 * events ends in the same standings. Every transaction locks the bet first and the player second,
 * so two of them cannot deadlock.
 */
@Injectable()
export class TournamentService {
  private readonly logger = new Logger(TournamentService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async settle(event: BetSettled): Promise<void> {
    const usdRate = this.config.usdRates.get(event.currency);
    if (!usdRate)
      throw new UnprocessableEventError(
        `No USD rate for currency "${event.currency}"`,
      );
    const points = calculatePoints(event, usdRate);

    const isNew = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.bet.createMany({
        data: {
          id: event.betId,
          playerId: event.playerId,
          currency: event.currency,
          stake: event.stake.toFixed(),
          winAmount: event.winAmount.toFixed(),
          settledAt: event.settledAt,
          usdRate: usdRate.toFixed(),
          points,
        },
        skipDuplicates: true,
      });
      if (count === 0) return false;
      if (points > 0n) {
        // Raw because Prisma's upsert has no GREATEST, and read-then-write would lose updates.
        await tx.$executeRaw`
          INSERT INTO player_scores (player_id, points, last_scored_at)
          VALUES (${event.playerId}, ${points}, ${event.settledAt})
          ON CONFLICT (player_id) DO UPDATE SET
            points = player_scores.points + EXCLUDED.points,
            last_scored_at = GREATEST(player_scores.last_scored_at, EXCLUDED.last_scored_at)`;
      }
      return true;
    });

    if (!isNew) await this.reportConflict(event);
  }

  async rollback({ betId }: BetRollback): Promise<void> {
    const rolledBackAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      // An unknown bet leaves a tombstone: its settlement will find the id taken and earn nothing.
      const { count } = await tx.bet.createMany({
        data: { id: betId, rolledBackAt },
        skipDuplicates: true,
      });
      if (count === 1) return;

      const [bet] = await tx.bet.updateManyAndReturn({
        where: { id: betId, rolledBackAt: null },
        data: { rolledBackAt },
        select: { playerId: true, points: true },
      });
      if (!bet?.playerId || bet.points === 0n) return;

      // Lock first, aggregate second: the aggregate then sees every bet already added to the total.
      await tx.$queryRaw`
        SELECT 1 FROM player_scores WHERE player_id = ${bet.playerId} FOR UPDATE`;
      const remaining = await tx.bet.aggregate({
        where: {
          playerId: bet.playerId,
          rolledBackAt: null,
          points: { gt: 0 },
        },
        _max: { settledAt: true },
      });
      await tx.playerScore.update({
        where: { playerId: bet.playerId },
        data: {
          points: { decrement: bet.points },
          lastScoredAt: remaining._max.settledAt,
        },
      });
    });
  }

  /** The first version of a bet wins. A different second version hints at a producer bug. */
  private async reportConflict(event: BetSettled): Promise<void> {
    const stored = await this.prisma.bet.findUnique({
      where: { id: event.betId },
    });
    // Without a player it is the tombstone of an early rollback, there is nothing to compare.
    if (!stored?.playerId) return;
    const same =
      stored.playerId === event.playerId &&
      stored.currency === event.currency &&
      stored.stake?.eq(event.stake.toFixed()) &&
      stored.winAmount?.eq(event.winAmount.toFixed()) &&
      stored.settledAt?.getTime() === event.settledAt.getTime();
    if (!same)
      this.logger.warn(
        `Ignored a bet.settled for ${event.betId} that differs from the one already counted`,
      );
  }
}
