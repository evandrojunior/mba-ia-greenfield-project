import { ApiProperty } from '@nestjs/swagger';
import { Video, VideoProcessingStatus } from '../entities/video.entity';

export class CompleteUploadResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({
    enum: VideoProcessingStatus,
    example: VideoProcessingStatus.PROCESSING,
  })
  processing_status: VideoProcessingStatus;

  static from(video: Video): CompleteUploadResponseDto {
    const dto = new CompleteUploadResponseDto();
    dto.public_id = video.public_id;
    dto.processing_status = video.processing_status;
    return dto;
  }
}
