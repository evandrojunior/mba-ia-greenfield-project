import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorResponse } from '../common/openapi/api-error-response.decorator';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { ListPartsResponseDto } from './dto/list-parts-response.dto';
import { SignPartsResponseDto } from './dto/sign-parts-response.dto';
import { SignPartsDto } from './dto/sign-parts.dto';
import { VideoUploadsService } from './video-uploads.service';

// O limite global de requisições foi decidido só para autenticação.
@SkipThrottle()
@ApiTags('videos')
@Controller('videos/:publicId/upload')
export class VideoUploadsController {
  constructor(private readonly videoUploadsService: VideoUploadsService) {}

  @Post('part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign upload part URLs',
    description:
      'Returns temporary URLs to send the requested parts with PUT directly to the object storage. Keep the ETag header of each response to complete the upload.',
  })
  @ApiResponse({
    status: 200,
    description: 'URLs signed',
    type: SignPartsResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(401, 'Missing or invalid access token')
  @ApiErrorResponse(
    404,
    'VIDEO_NOT_FOUND: the video does not exist or belongs to another user',
  )
  @ApiErrorResponse(409, 'VIDEO_NOT_UPLOADING: the video is not being uploaded')
  async signParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: SignPartsDto,
  ): Promise<SignPartsResponseDto> {
    const parts = await this.videoUploadsService.signParts(
      user.sub,
      publicId,
      dto.part_numbers,
    );
    return SignPartsResponseDto.from(parts);
  }

  @Get('parts')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List uploaded parts',
    description:
      'Lists the parts already received by the storage, to resume an interrupted upload.',
  })
  @ApiResponse({
    status: 200,
    description: 'Parts already received',
    type: ListPartsResponseDto,
  })
  @ApiErrorResponse(401, 'Missing or invalid access token')
  @ApiErrorResponse(
    404,
    'VIDEO_NOT_FOUND: the video does not exist or belongs to another user',
  )
  @ApiErrorResponse(409, 'VIDEO_NOT_UPLOADING: the video is not being uploaded')
  @ApiErrorResponse(410, 'UPLOAD_EXPIRED: the storage discarded the upload')
  async listParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<ListPartsResponseDto> {
    const parts = await this.videoUploadsService.listParts(user.sub, publicId);
    return ListPartsResponseDto.from(parts);
  }

  @Post('complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete an upload',
    description:
      'Assembles the file in the storage and enqueues its processing. Repeating the call while the video is processing is safe and does not duplicate the job.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed, processing enqueued',
    type: CompleteUploadResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(401, 'Missing or invalid access token')
  @ApiErrorResponse(
    404,
    'VIDEO_NOT_FOUND: the video does not exist or belongs to another user',
  )
  @ApiErrorResponse(
    409,
    'VIDEO_NOT_UPLOADING: the video is already ready or failed',
  )
  @ApiErrorResponse(410, 'UPLOAD_EXPIRED: the storage discarded the upload')
  @ApiErrorResponse(
    413,
    'FILE_TOO_LARGE: the file exceeds 10 GiB; it is deleted and the video fails',
  )
  @ApiErrorResponse(
    422,
    'INVALID_UPLOAD_PARTS: the storage rejected the list of parts; the upload stays open',
  )
  @ApiErrorResponse(
    503,
    'QUEUE_UNAVAILABLE: repeat the call to enqueue the processing',
  )
  async complete(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    const video = await this.videoUploadsService.complete(
      user.sub,
      publicId,
      dto.parts.map(({ part_number, etag }) => ({
        partNumber: part_number,
        etag,
      })),
    );
    return CompleteUploadResponseDto.from(video);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Cancel an upload',
    description: 'Aborts the upload and removes the draft video.',
  })
  @ApiResponse({ status: 204, description: 'Upload cancelled' })
  @ApiErrorResponse(401, 'Missing or invalid access token')
  @ApiErrorResponse(
    404,
    'VIDEO_NOT_FOUND: the video does not exist or belongs to another user',
  )
  @ApiErrorResponse(409, 'VIDEO_NOT_UPLOADING: the video is not being uploaded')
  async cancel(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<void> {
    return this.videoUploadsService.cancel(user.sub, publicId);
  }
}
