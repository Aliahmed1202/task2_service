import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  const corsOrigin = configService.get<string>(
    'CORS_ORIGIN',
    'http://localhost:3000',
  );
  app.enableCors({
    origin: corsOrigin === '*' ? true : corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  });

  const port = Number(configService.get<string>('PORT', '4000'));
  await app.listen(port);

  const logger = new Logger('Bootstrap');
  logger.log(`NestJS Live Chat Server running on http://localhost:${port}`);
  logger.log(`  - WebSocket (Socket.IO): ws://localhost:${port}`);
  logger.log(`  - SSE Stats Stream:      http://localhost:${port}/api/stats/stream`);
  logger.log(`  - REST API:              http://localhost:${port}/api/rooms`);
}

bootstrap();
