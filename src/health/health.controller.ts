import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  PrismaHealthIndicator,
} from '@nestjs/terminus';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly database: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly amqp: AmqpConnection,
  ) {}

  /** No dependencies here: a restart does not repair a database. */
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.database.pingCheck('database', this.prisma),
      () => this.checkRabbitMq(),
    ]);
  }

  /** Without the broker points stop growing, but the leaderboard can still be served. */
  private checkRabbitMq() {
    const indicator = this.indicators.check('rabbitmq');
    if (!this.amqp.connected) return indicator.degraded('Not connected');
    // A connection can outlive its channel, and the consumer goes with the channel.
    if (this.amqp.consumerTags.length === 0)
      return indicator.degraded('No consumer');
    return indicator.up();
  }
}
