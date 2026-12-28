import { Module } from '@nestjs/common';
import { CoreModule } from './core/core.module';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './video-processing/video-processing.module';

/** Raiz do processo que consome as filas. `UsersModule` registra `User`, exigido pela relação de `Channel`. */
@Module({
  imports: [CoreModule, UsersModule, VideoProcessingModule],
})
export class WorkerModule {}
