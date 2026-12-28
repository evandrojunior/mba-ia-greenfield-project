import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video, VideoPublicationStatus } from './entities/video.entity';
import { type NewVideo, VideosService } from './videos.service';

const uniqueViolation = (column: string) =>
  Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  });

describe('VideosService', () => {
  const repository = {
    create: jest.fn((data: Partial<Video>) => ({ ...data })),
    insert: jest.fn(),
    findOne: jest.fn(),
  };
  let service: VideosService;

  beforeEach(async () => {
    jest.clearAllMocks();
    repository.insert.mockReset().mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: repository },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('createDraft', () => {
    const data: NewVideo = {
      id: 'video-1',
      channel_id: 'channel-1',
      title: 'Férias',
      original_filename: 'Férias.mp4',
      original_key: 'videos/video-1/original',
      upload_id: 'upload-1',
    };
    const triedIds = () =>
      repository.insert.mock.calls.map(
        ([video]: [Partial<Video>]) => video.public_id,
      );

    it('should try another public_id when the first one is taken', async () => {
      repository.insert.mockRejectedValueOnce(uniqueViolation('public_id'));

      const video = await service.createDraft(data);

      expect(repository.insert).toHaveBeenCalledTimes(2);
      expect(new Set(triedIds()).size).toBe(2);
      expect(video).toMatchObject({ ...data, public_id: triedIds()[1] });
    });

    it('should give up after 5 attempts', async () => {
      const error = uniqueViolation('public_id');
      repository.insert.mockRejectedValue(error);

      await expect(service.createDraft(data)).rejects.toBe(error);
      expect(repository.insert).toHaveBeenCalledTimes(5);
    });

    it('should not retry other errors', async () => {
      const error = uniqueViolation('id');
      repository.insert.mockRejectedValue(error);

      await expect(service.createDraft(data)).rejects.toBe(error);
      expect(repository.insert).toHaveBeenCalledTimes(1);
    });
  });

  describe('matriz de acesso', () => {
    const { DRAFT, PUBLISHED } = VideoPublicationStatus;
    const givenVideo = (publication_status: VideoPublicationStatus | null) => {
      const video = publication_status && {
        publication_status,
        channel: { user_id: 'dono' },
      };
      repository.findOne.mockResolvedValue(video);
      return video;
    };

    it.each([
      [DRAFT, 'dono'],
      [PUBLISHED, 'dono'],
      [PUBLISHED, 'outro'],
      [PUBLISHED, undefined],
    ])('findVisible should return a %s video to %s', async (status, userId) => {
      const video = givenVideo(status);
      await expect(service.findVisible('abc', userId)).resolves.toBe(video);
    });

    it.each([
      [DRAFT, 'outro'],
      [DRAFT, undefined],
      [null, 'dono'],
      [null, undefined],
    ])('findVisible should hide a %s video from %s', async (status, userId) => {
      givenVideo(status);
      await expect(service.findVisible('abc', userId)).rejects.toThrow(
        VideoNotFoundException,
      );
    });

    it.each([DRAFT, PUBLISHED])(
      'findOwned should return a %s video to its owner',
      async (status) => {
        const video = givenVideo(status);
        await expect(service.findOwned('abc', 'dono')).resolves.toBe(video);
      },
    );

    it.each([DRAFT, PUBLISHED, null])(
      'findOwned should hide a %s video from another user',
      async (status) => {
        givenVideo(status);
        await expect(service.findOwned('abc', 'outro')).rejects.toThrow(
          VideoNotFoundException,
        );
      },
    );
  });
});
