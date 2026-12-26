import { BadRequestException, Controller, Get, Headers } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { idSchema } from '../tournament/bet-events.js';
import { Leaderboard } from './leaderboard.dto.js';
import { LeaderboardService } from './leaderboard.service.js';

@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  @ApiOperation({ summary: 'The top 100 and the position of one player' })
  @ApiHeader({ name: 'X-Player-Id', required: true, example: 'alice' })
  @ApiOkResponse({ type: Leaderboard })
  @ApiBadRequestResponse({ description: 'X-Player-Id is missing or invalid' })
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
