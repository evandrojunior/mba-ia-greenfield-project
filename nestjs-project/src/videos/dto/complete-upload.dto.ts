import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_UPLOAD_PARTS } from '../videos.constants';

export class CompletedPartDto {
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MAX_UPLOAD_PARTS })
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_PARTS)
  part_number: number;

  @ApiProperty({
    description: 'Header `ETag` devolvido pelo storage no envio da parte.',
    minLength: 1,
  })
  @IsString()
  @IsNotEmpty()
  etag: string;
}

export class CompleteUploadDto {
  @ApiProperty({
    description: 'Todas as partes enviadas, sem repetição.',
    type: [CompletedPartDto],
    minItems: 1,
    maxItems: MAX_UPLOAD_PARTS,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_UPLOAD_PARTS)
  @ArrayUnique((part: CompletedPartDto | null) => part?.part_number)
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts: CompletedPartDto[];
}
