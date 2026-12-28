import { ApiProperty } from '@nestjs/swagger';
import type { StoredPart } from '../../storage/storage.service';
import { UPLOAD_PART_SIZE_BYTES } from '../videos.constants';

export class StoredPartDto {
  @ApiProperty({ type: 'integer', example: 1 })
  part_number: number;

  @ApiProperty({ example: '"9b2cf535f27731c974343645a3985328"' })
  etag: string;

  @ApiProperty({
    type: 'integer',
    description: 'Tamanho em bytes',
    example: UPLOAD_PART_SIZE_BYTES,
  })
  size: number;
}

export class ListPartsResponseDto {
  @ApiProperty({
    type: [StoredPartDto],
    description: 'Partes já recebidas pelo storage',
  })
  parts: StoredPartDto[];

  @ApiProperty({
    type: 'integer',
    description: 'Tamanho em bytes de cada parte, exceto a última',
    example: UPLOAD_PART_SIZE_BYTES,
  })
  part_size: number;

  static from(parts: StoredPart[]): ListPartsResponseDto {
    const dto = new ListPartsResponseDto();
    dto.parts = parts.map(({ partNumber, etag, size }) => ({
      part_number: partNumber,
      etag,
      size,
    }));
    dto.part_size = UPLOAD_PART_SIZE_BYTES;
    return dto;
  }
}
