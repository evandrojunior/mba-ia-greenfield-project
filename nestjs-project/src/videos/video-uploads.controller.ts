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
import { ApiErrorResponse } from '../common/openapi/api-error-response.decorator';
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
}
