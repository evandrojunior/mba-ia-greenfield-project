import { Test } from '@nestjs/testing';
import { MediaService } from '../media/media.service';
import { StorageService } from '../storage/storage.service';
import {
  type Video,
  VideoFailureReason,
  VideoProcessingStatus,
} from '../videos/entities/video.entity';
import { VideosService } from '../videos/videos.service';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService', () => {
  const videos = { findById: jest.fn(), transition: jest.fn() };
  const storage = { signGetObject: jest.fn(), putObject: jest.fn() };
  const media = { probe: jest.fn(), extractFrame: jest.fn() };
  let service: VideoProcessingService;

  const video = {
    id: 'video-id',
    original_key: 'videos/video-id/original',
    processing_status: VideoProcessingStatus.PROCESSING,
  } as Video;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: VideosService, useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: MediaService, useValue: media },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
    videos.findById.mockResolvedValue(video);
    storage.signGetObject.mockResolvedValue('http://internal/original');
    media.probe.mockResolvedValue({ durationSeconds: 5 });
    media.extractFrame.mockResolvedValue(Buffer.from('jpeg'));
  });

  it('should ignore a video that does not exist', async () => {
    videos.findById.mockResolvedValue(null);

    await service.process('video-id');

    expect(media.probe).not.toHaveBeenCalled();
    expect(videos.transition).not.toHaveBeenCalled();
  });

  it.each([
    VideoProcessingStatus.UPLOADING,
    VideoProcessingStatus.READY,
    VideoProcessingStatus.FAILED,
  ])('should ignore a video in %s', async (processing_status) => {
    videos.findById.mockResolvedValue({ ...video, processing_status });

    await service.process('video-id');

    expect(media.probe).not.toHaveBeenCalled();
    expect(videos.transition).not.toHaveBeenCalled();
  });

  it('should store the thumbnail before moving the video to ready', async () => {
    const calls: string[] = [];
    storage.putObject.mockImplementation(() => calls.push('thumbnail'));
    videos.transition.mockImplementation(() => calls.push('transition'));

    await service.process('video-id');

    expect(calls).toEqual(['thumbnail', 'transition']);
  });

  it('should not change the video when the thumbnail cannot be stored', async () => {
    storage.putObject.mockRejectedValue(new Error('storage down'));

    await expect(service.process('video-id')).rejects.toThrow('storage down');

    expect(videos.transition).not.toHaveBeenCalled();
  });

  it('should only mark as failed a video that is still processing', async () => {
    await service.markFailed('video-id', VideoFailureReason.INVALID_MEDIA);

    expect(videos.transition).toHaveBeenCalledWith(
      'video-id',
      VideoProcessingStatus.PROCESSING,
      {
        processing_status: VideoProcessingStatus.FAILED,
        failure_reason: VideoFailureReason.INVALID_MEDIA,
      },
    );
  });
});
