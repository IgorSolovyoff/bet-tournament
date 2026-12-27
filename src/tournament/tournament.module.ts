import {
  MessageHandlerErrorBehavior,
  RabbitMQModule,
} from '@golevelup/nestjs-rabbitmq';
import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { MetricsModule } from '../metrics/metrics.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BetEventsConsumer } from './bet-events.consumer.js';
import { Reconciliation } from './reconciliation.js';
import { betsTopology } from './topology.js';
import { TournamentService } from './tournament.service.js';

@Module({
  imports: [
    PrismaModule,
    MetricsModule,
    RabbitMQModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        uri: config.rabbitmqUrl,
        prefetchCount: config.prefetch,
        ...betsTopology(config.retryDelayMs),
        connectionInitOptions: { wait: false },
        recoverFromBrokerCancellation: true,
        // The consumer handles its own errors. Should one escape, the library's default is an
        // immediate requeue, which would spin.
        defaultSubscribeErrorBehavior: MessageHandlerErrorBehavior.NACK,
      }),
    }),
  ],
  providers: [TournamentService, BetEventsConsumer, Reconciliation],
  exports: [RabbitMQModule],
})
export class TournamentModule {}
