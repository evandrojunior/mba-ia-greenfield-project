import { Test } from '@nestjs/testing';
import { UploadCleanupProcessor } from './video-processing/upload-cleanup.processor';
import { VideoProcessor } from './video-processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile and provide the queue consumers', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessor, { strict: false })).toBeInstanceOf(
      VideoProcessor,
    );
    expect(
      module.get(UploadCleanupProcessor, { strict: false }),
    ).toBeInstanceOf(UploadCleanupProcessor);
    await module.close();
  }, 30000);
});
