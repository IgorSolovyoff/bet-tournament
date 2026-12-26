import {
  MessageHandlerErrorBehavior,
  RabbitMQModule,
} from '@golevelup/nestjs-rabbitmq';
import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { MetricsModule } from '../metrics/metrics.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BetEventsConsumer } from './bet-events.consumer.js';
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
        recoverFromBrokerCancellation: true,
        // For errors that escape the handler, such as a failed publish to the dead letter queue.
        // The library's default is an immediate requeue, which would spin.
        defaultSubscribeErrorBehavior: MessageHandlerErrorBehavior.NACK,
      }),
    }),
  ],
  providers: [TournamentService, BetEventsConsumer],
  exports: [RabbitMQModule],
})
export class TournamentModule {}
