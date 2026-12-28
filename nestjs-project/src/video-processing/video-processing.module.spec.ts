import { createVideosTestingModule } from '../test/videos-testing-module';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

describe('VideoProcessingModule', () => {
  it('should compile and provide the video processing', async () => {
    const module = await createVideosTestingModule([VideoProcessingModule]);

    expect(
      module.get(VideoProcessingService, { strict: false }),
    ).toBeInstanceOf(VideoProcessingService);
    expect(module.get(VideoProcessor, { strict: false })).toBeInstanceOf(
      VideoProcessor,
    );
    await module.close();
  }, 30000);
});
