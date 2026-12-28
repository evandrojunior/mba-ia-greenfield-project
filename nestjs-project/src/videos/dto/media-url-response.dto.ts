import { ApiProperty } from '@nestjs/swagger';
import { MEDIA_URL_EXPIRATION_SECONDS } from '../videos.constants';

export class MediaUrlResponseDto {
  @ApiProperty({ format: 'uri', description: 'URL temporária do storage' })
  url: string;

  @ApiProperty({
    type: 'integer',
    description: 'Validade da URL em segundos',
    example: MEDIA_URL_EXPIRATION_SECONDS,
  })
  expires_in: number;

  static from(url: string): MediaUrlResponseDto {
    const dto = new MediaUrlResponseDto();
    dto.url = url;
    dto.expires_in = MEDIA_URL_EXPIRATION_SECONDS;
    return dto;
  }
}
