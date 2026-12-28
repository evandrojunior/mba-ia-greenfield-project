import { Test } from '@nestjs/testing';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import {
  type SignGetObjectOptions,
  StorageService,
} from '../storage/storage.service';
import { VideoProcessingStatus } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { VideosService } from './videos.service';

const { UPLOADING, PROCESSING, READY, FAILED } = VideoProcessingStatus;

const videoIn = (
  processing_status: VideoProcessingStatus,
  original_filename = 'aula.mp4',
) => ({
  processing_status,
  original_filename,
  original_key: 'videos/1/original',
  thumbnail_key: 'videos/1/thumbnail.jpg',
});

describe('VideoDeliveryService', () => {
  const videosService = { findVisible: jest.fn() };
  const storage = {
    signGetObject: jest.fn<Promise<string>, [string, SignGetObjectOptions]>(),
  };
  let service: VideoDeliveryService;

  beforeEach(async () => {
    jest.resetAllMocks();
    storage.signGetObject.mockResolvedValue('url-assinada');
    const module = await Test.createTestingModule({
      providers: [
        VideoDeliveryService,
        { provide: VideosService, useValue: videosService },
        { provide: StorageService, useValue: storage },
      ],
    }).compile();
    service = module.get(VideoDeliveryService);
  });

  const methods = [
    'getStreamUrl',
    'getDownloadUrl',
    'getThumbnailUrl',
  ] as const;

  describe.each(methods)('%s', (method) => {
    it('should propagate VIDEO_NOT_FOUND, never VIDEO_NOT_READY, without access', async () => {
      videosService.findVisible.mockRejectedValue(new VideoNotFoundException());

      await expect(service[method]('abc', 'outro')).rejects.toThrow(
        VideoNotFoundException,
      );
      expect(videosService.findVisible).toHaveBeenCalledWith('abc', 'outro');
    });

    it.each([UPLOADING, PROCESSING, FAILED])(
      'should fail with VIDEO_NOT_READY when the video is %s',
      async (status) => {
        videosService.findVisible.mockResolvedValue(videoIn(status));

        await expect(service[method]('abc', 'dono')).rejects.toThrow(
          VideoNotReadyException,
        );
        expect(storage.signGetObject).not.toHaveBeenCalled();
      },
    );

    it('should sign the public URL for one hour', async () => {
      videosService.findVisible.mockResolvedValue(videoIn(READY));

      await expect(service[method]('abc')).resolves.toBe('url-assinada');
      expect(storage.signGetObject).toHaveBeenCalledWith(
        method === 'getThumbnailUrl'
          ? 'videos/1/thumbnail.jpg'
          : 'videos/1/original',
        expect.objectContaining({ endpoint: 'public', expiresIn: 3600 }),
      );
    });
  });

  it.each([
    ['aula.mp4', 'aula.mp4', 'aula.mp4'],
    ['férias "2026".mp4', 'f_rias _2026_.mp4', 'f%C3%A9rias%20%222026%22.mp4'],
    [
      'a\r\nSet-Cookie: x.mp4',
      'a__Set-Cookie: x.mp4',
      'a%0D%0ASet-Cookie%3A%20x.mp4',
    ],
    ["100%('*).mp4", "100_('*).mp4", '100%25%28%27%2A%29.mp4'],
  ])(
    'should encode the download name %j',
    async (filename, fallback, encoded) => {
      videosService.findVisible.mockResolvedValue(videoIn(READY, filename));

      await service.getDownloadUrl('abc');

      const [, { contentDisposition }] = storage.signGetObject.mock.calls[0];
      expect(contentDisposition).toBe(
        `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      );
    },
  );
});
