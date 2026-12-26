import { Module } from '@nestjs/common';
import { ConfigModule } from './config.module.js';
import { LeaderboardModule } from './leaderboard/leaderboard.module.js';
import { TournamentModule } from './tournament/tournament.module.js';

@Module({ imports: [ConfigModule, TournamentModule, LeaderboardModule] })
export class AppModule {}
