import { ApiProperty } from '@nestjs/swagger';
import {
  Video,
  VideoFailureReason,
  VideoProcessingStatus,
  VideoPublicationStatus,
} from '../entities/video.entity';

export class VideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minhas férias' })
  title: string;

  @ApiProperty({
    enum: VideoProcessingStatus,
    example: VideoProcessingStatus.READY,
  })
  processing_status: VideoProcessingStatus;

  @ApiProperty({
    enum: VideoPublicationStatus,
    example: VideoPublicationStatus.DRAFT,
  })
  publication_status: VideoPublicationStatus;

  @ApiProperty({
    enum: VideoFailureReason,
    nullable: true,
    description: 'Preenchido só quando `processing_status` é `failed`',
    example: null,
  })
  failure_reason: VideoFailureReason | null;

  @ApiProperty({ type: 'number', nullable: true, example: 12.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: 'string', nullable: true, example: 'h264' })
  video_codec: string | null;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Nulo também quando o vídeo não tem áudio',
    example: 'aac',
  })
  audio_codec: string | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'Em bits por segundo',
    example: 5000000,
  })
  bitrate: number | null;

  @ApiProperty({ type: 'integer', nullable: true, example: 7812500 })
  size_bytes: number | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  created_at: Date;

  static from(video: Video): VideoResponseDto {
    const dto = new VideoResponseDto();
    dto.public_id = video.public_id;
    dto.title = video.title;
    dto.processing_status = video.processing_status;
    dto.publication_status = video.publication_status;
    dto.failure_reason = video.failure_reason;
    dto.duration_seconds = video.duration_seconds;
    dto.width = video.width;
    dto.height = video.height;
    dto.video_codec = video.video_codec;
    dto.audio_codec = video.audio_codec;
    dto.bitrate = video.bitrate;
    dto.size_bytes = video.size_bytes;
    dto.created_at = video.created_at;
    return dto;
  }
}
