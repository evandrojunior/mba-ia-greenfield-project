import { createVideosTestingModule } from '../test/videos-testing-module';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

describe('VideosModule', () => {
  it('should compile and provide the video services', async () => {
    const module = await createVideosTestingModule();

    expect(module.get(VideosService, { strict: false })).toBeDefined();
    expect(module.get(VideoUploadsService, { strict: false })).toBeDefined();
    await module.close();
  }, 30000);
});
