import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from '../media/media.errors';
import { VideoFailureReason } from '../videos/entities/video.entity';
import type { ProcessVideoJobData } from '../videos/video-uploads.service';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

describe('VideoProcessor', () => {
  const service = { process: jest.fn(), markFailed: jest.fn() };
  let processor: VideoProcessor;

  const createJob = (finishedOn?: number) =>
    ({
      data: { videoId: 'video-id' },
      attemptsMade: 1,
      finishedOn,
    }) as Job<ProcessVideoJobData>;

  const captureError = (): Promise<Error> =>
    processor.process(createJob()).then(
      () => {
        throw new Error('Expected a rejection');
      },
      (error: Error) => error,
    );

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: VideoProcessingService, useValue: service },
      ],
    }).compile();
    processor = module.get(VideoProcessor);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  it('should make invalid media an unrecoverable failure', async () => {
    service.process.mockRejectedValue(new InvalidMediaError('no video stream'));

    const error = await captureError();

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(error.message).toBe('Invalid media: no video stream');
  });

  it('should keep other failures retryable', async () => {
    const failure = new Error('storage down');
    service.process.mockRejectedValue(failure);

    await expect(captureError()).resolves.toBe(failure);
  });

  it('should not mark the video as failed while there are attempts left', async () => {
    await processor.onFailed(createJob(), new Error('storage down'));

    expect(service.markFailed).not.toHaveBeenCalled();
  });

  it('should mark invalid media as INVALID_MEDIA', async () => {
    service.process.mockRejectedValue(new InvalidMediaError('no video stream'));

    await processor.onFailed(createJob(Date.now()), await captureError());

    expect(service.markFailed).toHaveBeenCalledWith(
      'video-id',
      VideoFailureReason.INVALID_MEDIA,
    );
  });

  it.each([
    ['an exhausted transient failure', new Error('storage down')],
    [
      'a stalled job',
      new UnrecoverableError('job stalled more than allowable limit'),
    ],
  ])('should mark %s as PROCESSING_ERROR', async (_case, error) => {
    await processor.onFailed(createJob(Date.now()), error);

    expect(service.markFailed).toHaveBeenCalledWith(
      'video-id',
      VideoFailureReason.PROCESSING_ERROR,
    );
  });

  it('should not reject when the failure cannot be recorded', async () => {
    service.markFailed.mockRejectedValue(new Error('database down'));

    await expect(
      processor.onFailed(createJob(Date.now()), new Error('storage down')),
    ).resolves.toBeUndefined();
  });

  it('should ignore a failure without a job', async () => {
    await processor.onFailed(undefined, new Error('unknown'));

    expect(service.markFailed).not.toHaveBeenCalled();
  });
});
