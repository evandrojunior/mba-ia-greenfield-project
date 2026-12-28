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
  /** Números das partes a enviar, sem repetição: até 100 por chamada. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS_PER_SIGN_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(MAX_UPLOAD_PARTS, { each: true })
  part_numbers: number[];
}
