import { ApiProperty } from '@nestjs/swagger';
import type { SignedPart } from '../video-uploads.service';
import { PART_URL_EXPIRATION_SECONDS } from '../videos.constants';

export class SignedPartDto {
  @ApiProperty({ type: 'integer', example: 1 })
  part_number: number;

  @ApiProperty({
    format: 'uri',
    description: 'URL temporária para enviar a parte com PUT',
  })
  url: string;
}

export class SignPartsResponseDto {
  @ApiProperty({ type: [SignedPartDto] })
  parts: SignedPartDto[];

  @ApiProperty({
    type: 'integer',
    description: 'Validade das URLs em segundos',
    example: PART_URL_EXPIRATION_SECONDS,
  })
  expires_in: number;

  static from(parts: SignedPart[]): SignPartsResponseDto {
    const dto = new SignPartsResponseDto();
    dto.parts = parts.map(({ partNumber, url }) => ({
      part_number: partNumber,
      url,
    }));
    dto.expires_in = PART_URL_EXPIRATION_SECONDS;
    return dto;
  }
}
