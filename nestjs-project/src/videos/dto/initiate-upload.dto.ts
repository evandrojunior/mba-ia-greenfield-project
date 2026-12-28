import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_VIDEO_SIZE_BYTES, VIDEO_CONTENT_TYPES } from '../videos.constants';

export class InitiateUploadDto {
  @ApiProperty({
    description:
      'Nome do arquivo escolhido pelo usuário; sem a extensão, vira o título.',
    minLength: 1,
    maxLength: 255,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  // O Postgres não grava o caractere nulo em texto.
  @Matches(/^[^\0]*$/, { message: 'filename must not contain null characters' })
  filename: string;

  @ApiProperty({ description: 'Tipo do arquivo.', enum: VIDEO_CONTENT_TYPES })
  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: string;

  @ApiProperty({
    description: 'Tamanho do arquivo em bytes, até 10 GiB.',
    type: 'integer',
    format: 'int64',
    minimum: 1,
    maximum: MAX_VIDEO_SIZE_BYTES,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size: number;
}
