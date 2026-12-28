import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import {
  MAX_PARTS_PER_SIGN_REQUEST,
  MAX_UPLOAD_PARTS,
} from '../videos.constants';

export class SignPartsDto {
  @ApiProperty({
    description: 'Números das partes a enviar, sem repetição.',
    type: 'array',
    items: { type: 'integer', minimum: 1, maximum: MAX_UPLOAD_PARTS },
    minItems: 1,
    maxItems: MAX_PARTS_PER_SIGN_REQUEST,
    uniqueItems: true,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS_PER_SIGN_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(MAX_UPLOAD_PARTS, { each: true })
  part_numbers: number[];
}
