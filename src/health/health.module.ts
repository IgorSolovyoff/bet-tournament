import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TournamentModule } from '../tournament/tournament.module.js';
import { HealthController } from './health.controller.js';

@Module({
  imports: [TerminusModule, PrismaModule, TournamentModule],
  controllers: [HealthController],
})
export class HealthModule {}
