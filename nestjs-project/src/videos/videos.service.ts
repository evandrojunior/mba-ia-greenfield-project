import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors.util';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video, VideoPublicationStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';

const PUBLIC_ID_COLUMN = 'public_id';
const MAX_PUBLIC_ID_ATTEMPTS = 5;

export type NewVideo = Pick<
  Video,
  | 'id'
  | 'channel_id'
  | 'title'
  | 'original_filename'
  | 'original_key'
  | 'upload_id'
>;

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videos: Repository<Video>,
  ) {}

  async createDraft(data: NewVideo): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const video = this.videos.create({
        ...data,
        public_id: generatePublicId(),
      });
      try {
        await this.videos.insert(video);
        return video;
      } catch (error) {
        const canRetry =
          attempt < MAX_PUBLIC_ID_ATTEMPTS &&
          isPgUniqueViolationOnColumn(error, PUBLIC_ID_COLUMN);
        if (!canRetry) throw error;
      }
    }
  }

  /** Só para o dono; para os demais, o vídeo se comporta como inexistente. */
  async findOwned(publicId: string, userId: string): Promise<Video> {
    const video = await this.findWithChannel(publicId);
    if (!video || !this.isOwner(video, userId)) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  /** `published` para todos; `draft` só para o dono. */
  async findVisible(publicId: string, userId?: string): Promise<Video> {
    const video = await this.findWithChannel(publicId);
    const visible =
      video?.publication_status === VideoPublicationStatus.PUBLISHED ||
      (video && this.isOwner(video, userId));
    if (!video || !visible) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async findWithChannel(publicId: string): Promise<Video | null> {
    return this.videos.findOne({
      where: { public_id: publicId },
      relations: ['channel'],
    });
  }

  private isOwner(video: Video, userId: string | undefined): boolean {
    return userId !== undefined && video.channel.user_id === userId;
  }
}
