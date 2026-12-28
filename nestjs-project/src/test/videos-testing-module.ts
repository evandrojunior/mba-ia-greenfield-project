import type { ModuleMetadata } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { CoreModule } from '../core/core.module';
import { UsersModule } from '../users/users.module';
import { VideosModule } from '../videos/videos.module';

/** `VideosModule` com Postgres, MinIO e Redis reais. `UsersModule` registra `User`, exigido por `Channel`. */
export async function createVideosTestingModule(
  extraImports: NonNullable<ModuleMetadata['imports']> = [],
): Promise<TestingModule> {
  const module = await Test.createTestingModule({
    imports: [CoreModule, UsersModule, VideosModule, ...extraImports],
  }).compile();
  return module.init();
}
