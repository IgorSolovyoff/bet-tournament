import { Module } from '@nestjs/common';
import { ConfigModule } from './config.module.js';
import { HealthModule } from './health/health.module.js';
import { LeaderboardModule } from './leaderboard/leaderboard.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { TournamentModule } from './tournament/tournament.module.js';

@Module({
  imports: [
    ConfigModule,
    TournamentModule,
    LeaderboardModule,
    HealthModule,
    MetricsModule,
  ],
})
export class AppModule {}
