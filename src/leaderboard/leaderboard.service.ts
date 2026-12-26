import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const TOP_SIZE = 100;

export interface Standing {
  /** Null until the player has points. */
  rank: number | null;
  playerId: string;
  points: number;
}

export interface Leaderboard {
  top: Standing[];
  player: Standing;
}

/** More points first, then whoever reached the total earlier, then playerId, so every rank is unique. */
@Injectable()
export class LeaderboardService {
  constructor(private readonly prisma: PrismaService) {}

  get(playerId: string): Promise<Leaderboard> {
    return this.prisma.$transaction(
      async (tx) => {
        const top = await tx.playerScore.findMany({
          where: { points: { gt: 0 } },
          orderBy: [
            { points: 'desc' },
            { lastScoredAt: 'asc' },
            { playerId: 'asc' },
          ],
          take: TOP_SIZE,
        });
        const player = await tx.playerScore.findUnique({
          where: { playerId, points: { gt: 0 } },
        });
        // ponytail: counts every player ahead, so the cost grows with the rank (about 20 ms in the
        // middle of a million players). Cache or approximate deep ranks if that becomes too slow.
        const ahead =
          player &&
          (await tx.playerScore.count({
            where: {
              // Implied by the OR below, spelled out so that PostgreSQL can use the index range.
              points: { gte: player.points },
              OR: [
                { points: { gt: player.points } },
                {
                  points: player.points,
                  lastScoredAt: { lt: player.lastScoredAt! },
                },
                {
                  points: player.points,
                  lastScoredAt: player.lastScoredAt,
                  playerId: { lt: playerId },
                },
              ],
            },
          }));
        return {
          top: top.map((row, index) => ({
            rank: index + 1,
            playerId: row.playerId,
            points: Number(row.points),
          })),
          player: {
            rank: ahead === null ? null : ahead + 1,
            playerId,
            points: Number(player?.points ?? 0),
          },
        };
      },
      // One snapshot, so the player's rank always agrees with the top.
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
