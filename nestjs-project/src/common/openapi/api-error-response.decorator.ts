import { ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ApiErrorEnvelope } from './api-error-envelope.dto';

/** `@ApiResponse` de erro com o envelope comum da API. */
export const ApiErrorResponse = (status: number, description: string) =>
  ApiResponse({
    status,
    description,
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  });
