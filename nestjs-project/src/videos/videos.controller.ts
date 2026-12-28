import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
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
import { InitiateUploadResponseDto } from './dto/initiate-upload-response.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { VideoUploadsService } from './video-uploads.service';

// O limite global de requisições foi decidido só para autenticação.
@SkipThrottle()
@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videoUploadsService: VideoUploadsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates a draft video in the channel of the user and opens a multipart upload. The file parts are sent directly to the object storage.',
  })
  @ApiResponse({
    status: 201,
    description: 'Upload started',
    type: InitiateUploadResponseDto,
  })
  @ApiErrorResponse(400, 'Validation failed')
  @ApiErrorResponse(401, 'Missing or invalid access token')
  @ApiErrorResponse(404, 'CHANNEL_NOT_FOUND: the user has no channel')
  async initiateUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitiateUploadDto,
  ): Promise<InitiateUploadResponseDto> {
    const upload = await this.videoUploadsService.initiate(user.sub, {
      filename: dto.filename,
      contentType: dto.content_type,
      size: dto.size,
    });
    return InitiateUploadResponseDto.from(upload);
  }
}
