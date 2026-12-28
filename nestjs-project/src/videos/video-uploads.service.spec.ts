import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  FileTooLargeException,
  InvalidUploadPartsException,
  QueueUnavailableException,
  UploadExpiredException,
  VideoNotFoundException,
  VideoNotUploadingException,
} from '../common/exceptions/domain.exception';
import {
  StorageInvalidPartsError,
  StorageUploadNotFoundError,
} from '../storage/storage.errors';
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
    findById: jest.fn(),
    transition: jest.fn(),
    deleteUploading: jest.fn(),
    findUploadingOlderThan: jest.fn(),
  };
  const channelsService = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    signUploadPart: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    getObjectSize: jest.fn(),
    deleteObject: jest.fn(),
  };
  const queue = { add: jest.fn() };
  const job = { isFailed: jest.fn(), retry: jest.fn() };
  let service: VideoUploadsService;

  beforeEach(async () => {
    jest.resetAllMocks();
    channelsService.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');
    queue.add.mockResolvedValue(job);
    job.isFailed.mockResolvedValue(false);
    videosService.createDraft.mockImplementation((data: NewVideo) =>
      Promise.resolve(data),
    );
    const module = await Test.createTestingModule({
      providers: [
        VideoUploadsService,
        { provide: VideosService, useValue: videosService },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storage },
        { provide: getQueueToken('video-processing'), useValue: queue },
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

  describe('complete', () => {
    const parts = [{ partNumber: 1, etag: '"a"' }];
    const LIMIT = 10_737_418_240;
    const run = () => service.complete('user-1', 'abc', parts);

    beforeEach(() => {
      videosService.findOwned.mockResolvedValue(videoIn(UPLOADING));
      videosService.transition.mockResolvedValue(true);
      videosService.findById.mockResolvedValue(videoIn(PROCESSING));
      storage.getObjectSize.mockResolvedValue(LIMIT);
    });

    it('should assemble, move to processing and enqueue, in this order', async () => {
      await expect(run()).resolves.toMatchObject({
        processing_status: PROCESSING,
      });

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
        parts,
      );
      expect(videosService.transition).toHaveBeenCalledWith(
        'video-1',
        UPLOADING,
        { processing_status: PROCESSING },
      );
      expect(queue.add).toHaveBeenCalledWith(
        'process',
        { videoId: 'video-1' },
        {
          jobId: 'video-1',
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
        },
      );
      const [transition] = videosService.transition.mock.invocationCallOrder;
      const [enqueue] = queue.add.mock.invocationCallOrder;
      expect(transition).toBeLessThan(enqueue);
    });

    it('should delete an object above the limit and fail the video without enqueueing', async () => {
      storage.getObjectSize.mockResolvedValue(LIMIT + 1);

      await expect(run()).rejects.toThrow(FileTooLargeException);

      expect(storage.deleteObject).toHaveBeenCalledWith(
        'videos/video-1/original',
      );
      expect(videosService.transition).toHaveBeenCalledWith(
        'video-1',
        UPLOADING,
        { processing_status: FAILED, failure_reason: 'FILE_TOO_LARGE' },
      );
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('should translate a refused list and keep the video uploading', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new StorageInvalidPartsError(),
      );

      await expect(run()).rejects.toThrow(InvalidUploadPartsException);
      expect(videosService.transition).not.toHaveBeenCalled();
    });

    it('should continue when a previous call already assembled the object', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new StorageUploadNotFoundError(),
      );

      await run();

      expect(videosService.transition).toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalled();
    });

    it('should fail with UPLOAD_EXPIRED when there is neither upload nor object', async () => {
      storage.completeMultipartUpload.mockRejectedValue(
        new StorageUploadNotFoundError(),
      );
      storage.getObjectSize.mockResolvedValue(null);

      await expect(run()).rejects.toThrow(UploadExpiredException);
      expect(videosService.transition).not.toHaveBeenCalled();
    });

    it('should not hide other storage errors', async () => {
      const error = new Error('storage down');
      storage.completeMultipartUpload.mockRejectedValue(error);

      await expect(run()).rejects.toBe(error);
    });

    describe('quando outro ator vence a corrida', () => {
      beforeEach(() => {
        videosService.transition.mockResolvedValue(false);
      });

      it('should delete the object when the video was removed', async () => {
        videosService.findById.mockResolvedValue(null);

        await expect(run()).rejects.toThrow(VideoNotFoundException);
        expect(storage.deleteObject).toHaveBeenCalledWith(
          'videos/video-1/original',
        );
        expect(queue.add).not.toHaveBeenCalled();
      });

      it('should behave as a repetition when another complete won', async () => {
        await expect(run()).resolves.toMatchObject({
          processing_status: PROCESSING,
        });
        expect(storage.deleteObject).not.toHaveBeenCalled();
        expect(queue.add).toHaveBeenCalledTimes(1);
      });
    });

    it('should only enqueue when the video is already processing', async () => {
      videosService.findOwned.mockResolvedValue(videoIn(PROCESSING));

      await run();

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(videosService.transition).not.toHaveBeenCalled();
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(job.retry).not.toHaveBeenCalled();
    });

    it('should retry the existing job when it had failed', async () => {
      videosService.findOwned.mockResolvedValue(videoIn(PROCESSING));
      job.isFailed.mockResolvedValue(true);

      await run();

      expect(job.retry).toHaveBeenCalledTimes(1);
    });

    it.each([READY, FAILED])(
      'should fail with VIDEO_NOT_UPLOADING when the video is %s',
      async (status) => {
        videosService.findOwned.mockResolvedValue(videoIn(status));

        await expect(run()).rejects.toThrow(VideoNotUploadingException);
        expect(queue.add).not.toHaveBeenCalled();
      },
    );

    it('should fail with QUEUE_UNAVAILABLE when the queue refuses the job', async () => {
      queue.add.mockRejectedValue(new Error('redis down'));

      await expect(run()).rejects.toThrow(QueueUnavailableException);
    });

    it('should not wait forever for a queue that never connected', async () => {
      queue.add.mockReturnValue(new Promise(() => undefined));

      await expect(run()).rejects.toThrow(QueueUnavailableException);
    }, 10_000);
  });

  /** Vídeo ainda em `uploading`: a limpeza do storage roda antes de a remoção valer. */
  const removeAfterCleanUp = async (
    _id: string,
    cleanUp: () => Promise<void>,
  ) => {
    await cleanUp();
    return true;
  };

  describe('cancel', () => {
    const run = () => service.cancel('user-1', 'abc');

    beforeEach(() => {
      videosService.findOwned.mockResolvedValue(videoIn(UPLOADING));
      videosService.deleteUploading.mockImplementation(removeAfterCleanUp);
    });

    it('should abort the upload and delete the object', async () => {
      await run();

      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        'videos/video-1/original',
        'upload-1',
      );
      expect(storage.deleteObject).toHaveBeenCalledWith(
        'videos/video-1/original',
      );
    });

    it('should still delete the object when the upload no longer exists', async () => {
      storage.abortMultipartUpload.mockRejectedValue(
        new StorageUploadNotFoundError(),
      );

      await expect(run()).resolves.toBeUndefined();
      expect(storage.deleteObject).toHaveBeenCalled();
    });

    it.each([
      ['VIDEO_NOT_UPLOADING', videoIn(PROCESSING), VideoNotUploadingException],
      ['VIDEO_NOT_FOUND', null, VideoNotFoundException],
    ])(
      'should fail with %s and keep the storage when nothing was removed',
      async (_code, current, exception) => {
        videosService.deleteUploading.mockResolvedValue(false);
        videosService.findById.mockResolvedValue(current);

        await expect(run()).rejects.toThrow(exception);
        expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
        expect(storage.deleteObject).not.toHaveBeenCalled();
      },
    );

    it('should propagate VIDEO_NOT_FOUND for a non-owner', async () => {
      videosService.findOwned.mockRejectedValue(new VideoNotFoundException());

      await expect(run()).rejects.toThrow(VideoNotFoundException);
      expect(videosService.deleteUploading).not.toHaveBeenCalled();
    });
  });

  describe('expireStaleUploads', () => {
    it('should keep going when one of the uploads fails', async () => {
      videosService.findUploadingOlderThan.mockResolvedValue([
        { ...videoIn(UPLOADING), id: 'video-1', original_key: 'key-1' },
        { ...videoIn(UPLOADING), id: 'video-2', original_key: 'key-2' },
      ]);
      videosService.deleteUploading.mockImplementation(removeAfterCleanUp);
      storage.abortMultipartUpload.mockRejectedValueOnce(
        new Error('storage down'),
      );

      await expect(service.expireStaleUploads()).resolves.toBeUndefined();

      expect(videosService.findUploadingOlderThan).toHaveBeenCalledWith(
        86_400_000,
      );
      expect(storage.deleteObject).toHaveBeenCalledWith('key-2');
    });
  });
});
