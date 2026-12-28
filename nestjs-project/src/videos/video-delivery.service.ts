import { Injectable } from '@nestjs/common';
import { VideoNotReadyException } from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import { Video, VideoProcessingStatus } from './entities/video.entity';
import { MEDIA_URL_EXPIRATION_SECONDS } from './videos.constants';
import { VideosService } from './videos.service';

@Injectable()
export class VideoDeliveryService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storage: StorageService,
  ) {}

  async getStreamUrl(publicId: string, userId?: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    return this.signUrl(video.original_key);
  }

  async getDownloadUrl(publicId: string, userId?: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    return this.signUrl(
      video.original_key,
      attachmentDisposition(video.original_filename),
    );
  }

  async getThumbnailUrl(publicId: string, userId?: string): Promise<string> {
    const video = await this.findReady(publicId, userId);
    // O worker grava a chave na mesma transição que leva o vídeo a `ready`.
    return this.signUrl(video.thumbnail_key!);
  }

  /** O acesso vem antes do estado: quem não pode ver o vídeo não descobre que ele existe. */
  private async findReady(publicId: string, userId?: string): Promise<Video> {
    const video = await this.videosService.findVisible(publicId, userId);
    if (video.processing_status !== VideoProcessingStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  private async signUrl(
    key: string,
    contentDisposition?: string,
  ): Promise<string> {
    return this.storage.signGetObject(key, {
      endpoint: 'public',
      expiresIn: MEDIA_URL_EXPIRATION_SECONDS,
      contentDisposition,
    });
  }
}

/** RFC 6266: `filename*` leva o nome completo; `filename` é a alternativa em ASCII. */
function attachmentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
