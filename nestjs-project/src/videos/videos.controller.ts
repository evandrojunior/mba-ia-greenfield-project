import {
  Body,
  Controller,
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
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { ApiErrorResponse } from '../common/openapi/api-error-response.decorator';
import { InitiateUploadResponseDto } from './dto/initiate-upload-response.dto';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { MediaUrlResponseDto } from './dto/media-url-response.dto';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

// Token opcional no OpenAPI: a chamada vale com ou sem o bearer.
const OPTIONAL_BEARER: Record<string, string[]>[] = [
  {},
  { 'access-token': [] },
];
const ACCESS_DESCRIPTION =
  'The token is optional: published videos are open to everyone, drafts only to their owner.';
const INVALID_TOKEN = 'The access token was sent and is invalid or expired';
const VIDEO_NOT_FOUND =
  'VIDEO_NOT_FOUND: the video does not exist, or is a draft of another user';
const VIDEO_NOT_READY = 'VIDEO_NOT_READY: the video is not ready yet';

// O limite global de requisições foi decidido só para autenticação.
@SkipThrottle()
@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly videoUploadsService: VideoUploadsService,
    private readonly videoDeliveryService: VideoDeliveryService,
  ) {}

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

  @Get(':publicId')
  @OptionalAuth()
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the state and the metadata of the video, in any processing status. ' +
      ACCESS_DESCRIPTION,
    security: OPTIONAL_BEARER,
  })
  @ApiResponse({
    status: 200,
    description: 'Video found',
    type: VideoResponseDto,
  })
  @ApiErrorResponse(401, INVALID_TOKEN)
  @ApiErrorResponse(404, VIDEO_NOT_FOUND)
  async findOne(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<VideoResponseDto> {
    return VideoResponseDto.from(
      await this.videosService.findVisible(publicId, user?.sub),
    );
  }

  @Get(':publicId/stream-url')
  @OptionalAuth()
  @ApiOperation({
    summary: 'Get a streaming URL',
    description:
      'Returns a temporary URL of the video that supports Range requests. ' +
      ACCESS_DESCRIPTION,
    security: OPTIONAL_BEARER,
  })
  @ApiResponse({
    status: 200,
    description: 'Streaming URL',
    type: MediaUrlResponseDto,
  })
  @ApiErrorResponse(401, INVALID_TOKEN)
  @ApiErrorResponse(404, VIDEO_NOT_FOUND)
  @ApiErrorResponse(409, VIDEO_NOT_READY)
  async getStreamUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<MediaUrlResponseDto> {
    return MediaUrlResponseDto.from(
      await this.videoDeliveryService.getStreamUrl(publicId, user?.sub),
    );
  }

  @Get(':publicId/download-url')
  @OptionalAuth()
  @ApiOperation({
    summary: 'Get a download URL',
    description:
      'Returns a temporary URL that downloads the video with its original file name. ' +
      ACCESS_DESCRIPTION,
    security: OPTIONAL_BEARER,
  })
  @ApiResponse({
    status: 200,
    description: 'Download URL',
    type: MediaUrlResponseDto,
  })
  @ApiErrorResponse(401, INVALID_TOKEN)
  @ApiErrorResponse(404, VIDEO_NOT_FOUND)
  @ApiErrorResponse(409, VIDEO_NOT_READY)
  async getDownloadUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<MediaUrlResponseDto> {
    return MediaUrlResponseDto.from(
      await this.videoDeliveryService.getDownloadUrl(publicId, user?.sub),
    );
  }

  @Get(':publicId/thumbnail-url')
  @OptionalAuth()
  @ApiOperation({
    summary: 'Get a thumbnail URL',
    description:
      'Returns a temporary URL of the JPEG thumbnail. ' + ACCESS_DESCRIPTION,
    security: OPTIONAL_BEARER,
  })
  @ApiResponse({
    status: 200,
    description: 'Thumbnail URL',
    type: MediaUrlResponseDto,
  })
  @ApiErrorResponse(401, INVALID_TOKEN)
  @ApiErrorResponse(404, VIDEO_NOT_FOUND)
  @ApiErrorResponse(409, VIDEO_NOT_READY)
  async getThumbnailUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<MediaUrlResponseDto> {
    return MediaUrlResponseDto.from(
      await this.videoDeliveryService.getThumbnailUrl(publicId, user?.sub),
    );
  }
}
