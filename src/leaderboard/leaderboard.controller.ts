import { BadRequestException, Controller, Get, Headers } from '@nestjs/common';
import { idSchema } from '../tournament/bet-events.js';
import { type Leaderboard, LeaderboardService } from './leaderboard.service.js';

@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  get(@Headers('x-player-id') header = ''): Promise<Leaderboard> {
    // Node decodes header bytes as latin1, clients send ids as UTF-8.
    const playerId = idSchema.safeParse(
      Buffer.from(header, 'latin1').toString(),
    );
    if (!playerId.success)
      throw new BadRequestException(
        'The X-Player-Id header is required, 1 to 128 characters',
      );
    return this.leaderboard.get(playerId.data);
  }
}
