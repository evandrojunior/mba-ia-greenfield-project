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
  /** Nome do arquivo escolhido pelo usuário; sem a extensão, vira o título. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  // O Postgres não grava o caractere nulo em texto.
  @Matches(/^[^\0]*$/, { message: 'filename must not contain null characters' })
  filename: string;

  /** Tipo do arquivo: `video/mp4`, `video/webm` ou `video/quicktime`. */
  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: string;

  /** Tamanho do arquivo em bytes, até 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size: number;
}
