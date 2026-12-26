import { BadRequestException, Controller, Get, Headers } from '@nestjs/common';
import { z } from 'zod';
import { type Leaderboard, LeaderboardService } from './leaderboard.service.js';

const playerIdSchema = z.string().trim().min(1).max(128);

@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  get(@Headers('x-player-id') header: unknown): Promise<Leaderboard> {
    const playerId = playerIdSchema.safeParse(header);
    if (!playerId.success)
      throw new BadRequestException(
        'The X-Player-Id header is required, 1 to 128 characters',
      );
    return this.leaderboard.get(playerId.data);
  }
}
