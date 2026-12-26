import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { APP_CONFIG, type AppConfig } from './config.js';
import { setupOpenApi } from './openapi.js';

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
setupOpenApi(app);
await app.listen(app.get<AppConfig>(APP_CONFIG).port);
