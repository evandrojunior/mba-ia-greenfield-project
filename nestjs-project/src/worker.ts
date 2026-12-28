import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Ao parar o container, o job em andamento termina antes de o processo sair.
  app.enableShutdownHooks();
  // `scripts/up.sh` espera por esta mensagem.
  new Logger('VideoWorker').log('Video worker started');
}
void bootstrap();
