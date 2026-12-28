import { ApiProperty } from '@nestjs/swagger';
import {
  VideoProcessingStatus,
  VideoPublicationStatus,
} from '../entities/video.entity';
import type { InitiatedUpload } from '../video-uploads.service';

export class InitiateUploadResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minhas férias' })
  title: string;

  @ApiProperty({
    enum: VideoProcessingStatus,
    example: VideoProcessingStatus.UPLOADING,
  })
  processing_status: VideoProcessingStatus;

  @ApiProperty({
    enum: VideoPublicationStatus,
    example: VideoPublicationStatus.DRAFT,
  })
  publication_status: VideoPublicationStatus;

  @ApiProperty({
    type: 'integer',
    description: 'Tamanho em bytes de cada parte, exceto a última',
    example: 67108864,
  })
  part_size: number;

  @ApiProperty({ type: 'integer', example: 160 })
  part_count: number;

  static from({ video, partSize, partCount }: InitiatedUpload) {
    const dto = new InitiateUploadResponseDto();
    dto.public_id = video.public_id;
    dto.title = video.title;
    dto.processing_status = video.processing_status;
    dto.publication_status = video.publication_status;
    dto.part_size = partSize;
    dto.part_count = partCount;
    return dto;
  }
}
