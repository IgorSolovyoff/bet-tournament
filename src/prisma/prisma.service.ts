import {
  Inject,
  Injectable,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG, type AppConfig } from '../config.js';
import { PrismaClient } from '../generated/prisma/client.js';

// Connections left for HTTP requests when every consumer slot holds one.
const HTTP_CONNECTIONS = 10;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({
      adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        max: config.prefetch + HTTP_CONNECTIONS,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  // Not onModuleDestroy: the consumer drains in beforeApplicationShutdown, which runs later than that.
  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
