import { Test } from '@nestjs/testing';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotUploadingException,
} from '../common/exceptions/domain.exception';
import { StorageUploadNotFoundError } from '../storage/storage.errors';
import { StorageService } from '../storage/storage.service';
import { VideoProcessingStatus } from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import { type NewVideo, VideosService } from './videos.service';

const { UPLOADING, PROCESSING, READY, FAILED } = VideoProcessingStatus;

const videoIn = (processing_status: VideoProcessingStatus) => ({
  id: 'video-1',
  public_id: 'abc',
  original_key: 'videos/video-1/original',
  upload_id: 'upload-1',
  processing_status,
});

describe('VideoUploadsService', () => {
  const videosService = {
    createDraft: jest.fn(),
    findOwned: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    signUploadPart: jest.fn(),
    listParts: jest.fn(),
  };
  let service: VideoUploadsService;

  beforeEach(async () => {
    jest.resetAllMocks();
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');
    videosService.createDraft.mockImplementation((data: NewVideo) =>
      Promise.resolve(data),
    );
    const module = await Test.createTestingModule({
      providers: [
        VideoUploadsService,
        { provide: VideosService, useValue: videosService },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storage },
      ],
    }).compile();
    module.useLogger(false);
    service = module.get(VideoUploadsService);
  });

  describe('initiate', () => {
    const input = {
      filename: 'férias.mp4',
      contentType: 'video/mp4',
      size: 100,
    };

    it('should fail with CHANNEL_NOT_FOUND for a user without a channel, before touching the storage', async () => {
      channelsService.findByUserId.mockResolvedValue(null);

      await expect(service.initiate('user-1', input)).rejects.toThrow(
        ChannelNotFoundException,
      );
      expect(storage.createMultipartUpload).not.toHaveBeenCalled();
      expect(videosService.createDraft).not.toHaveBeenCalled();
    });

    it('should store the draft with the key and the upload opened in the storage', async () => {
      await service.initiate('user-1', input);

      const [[draft]] = videosService.createDraft.mock.calls as [[NewVideo]];
      expect(draft).toMatchObject({
        channel_id: 'channel-1',
        original_filename: 'férias.mp4',
        original_key: `videos/${draft.id}/original`,
        upload_id: 'upload-1',
      });
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        draft.original_key,
        'video/mp4',
      );
    });

    it.each([
      [1, 1],
      [67_108_864, 1],
      [67_108_865, 2],
      [10_737_418_240, 160],
    ])('should split %d bytes into %d part(s)', async (size, partCount) => {
      const upload = await service.initiate('user-1', { ...input, size });

      expect(upload.partSize).toBe(67_108_864);
      expect(upload.partCount).toBe(partCount);
    });

    it.each([
      ['férias.mp4', 'férias'],
      ['aula.parte.1.mov', 'aula.parte.1'],
      ['sem extensao', 'sem extensao'],
      ['.mp4', '.mp4'],
    ])(
      'should turn the file name "%s" into the title "%s"',
      async (filename, title) => {
        await service.initiate('user-1', { ...input, filename });

        expect(videosService.createDraft).toHaveBeenCalledWith(
          expect.objectContaining({ title, original_filename: filename }),
        );
      },
    );

    it('should abort the upload and rethrow when the draft cannot be stored', async () => {
      const error = new Error('db down');
      videosService.createDraft.mockRejectedValue(error);

      await expect(service.initiate('user-1', input)).rejects.toBe(error);
      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-1',
      );
    });

    it('should keep the original error when the abort also fails', async () => {
      const error = new Error('db down');
      videosService.createDraft.mockRejectedValue(error);
      storage.abortMultipartUpload.mockRejectedValue(new Error('storage down'));

      await expect(service.initiate('user-1', input)).rejects.toBe(error);
    });
  });

  describe('signParts e listParts', () => {
    const operations: [string, () => Promise<unknown>][] = [
      ['signParts', () => service.signParts('user-1', 'abc', [1])],
      ['listParts', () => service.listParts('user-1', 'abc')],
    ];

    it.each(operations)(
      '%s should propagate VIDEO_NOT_FOUND for a non-owner',
      async (_name, run) => {
        videosService.findOwned.mockRejectedValue(new VideoNotFoundException());

        await expect(run()).rejects.toThrow(VideoNotFoundException);
        expect(videosService.findOwned).toHaveBeenCalledWith('abc', 'user-1');
      },
    );

    it.each(
      operations.flatMap(([name, run]) =>
        [PROCESSING, READY, FAILED].map((s) => [name, s, run] as const),
      ),
    )(
      '%s should fail with VIDEO_NOT_UPLOADING when the video is %s',
      async (_name, status, run) => {
        videosService.findOwned.mockResolvedValue(videoIn(status));

        await expect(run()).rejects.toThrow(VideoNotUploadingException);
      },
    );

    it('should sign each requested part for 900 seconds', async () => {
      videosService.findOwned.mockResolvedValue(videoIn(UPLOADING));
      storage.signUploadPart.mockImplementation(
        (_key: string, _upload: string, part: number) =>
          Promise.resolve(`url-${part}`),
      );

      await expect(service.signParts('user-1', 'abc', [2, 5])).resolves.toEqual(
        [
          { partNumber: 2, url: 'url-2' },
          { partNumber: 5, url: 'url-5' },
        ],
      );
      expect(storage.signUploadPart).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        2,
        900,
      );
    });

    it('should translate a discarded upload into UPLOAD_EXPIRED', async () => {
      videosService.findOwned.mockResolvedValue(videoIn(UPLOADING));
      storage.listParts.mockRejectedValue(new StorageUploadNotFoundError());

      await expect(service.listParts('user-1', 'abc')).rejects.toThrow(
        UploadExpiredException,
      );
    });

    it('should not hide other storage errors', async () => {
      const error = new Error('storage down');
      videosService.findOwned.mockResolvedValue(videoIn(UPLOADING));
      storage.listParts.mockRejectedValue(error);

      await expect(service.listParts('user-1', 'abc')).rejects.toBe(error);
    });
  });
});
