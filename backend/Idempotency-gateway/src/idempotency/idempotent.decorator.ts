import { applyDecorators, UseInterceptors } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiHeader,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  IDEMPOTENCY_KEY_HEADER,
  KEY_REUSED_MESSAGE,
  KEY_STILL_PROCESSING_MESSAGE,
} from './idempotency.constants.js';
import { IdempotencyInterceptor } from './idempotency.interceptor.js';

/**
 * Makes a route idempotent: it requires an Idempotency-Key header, runs once
 * per key, replays the saved response to retries, and answers 422 when a key
 * is reused with a different body. Also documents all of this in Swagger.
 */
export function Idempotent(): MethodDecorator & ClassDecorator {
  return applyDecorators(
    UseInterceptors(IdempotencyInterceptor),
    ApiHeader({
      name: IDEMPOTENCY_KEY_HEADER,
      required: true,
      description:
        'Unique key for this payment attempt (a UUID is ideal). ' +
        'Retries of the same attempt must send the same key and body.',
      schema: { type: 'string', maxLength: 255 },
    }),
    ApiUnprocessableEntityResponse({ description: KEY_REUSED_MESSAGE }),
    ApiConflictResponse({
      description:
        'Only if the first request with this key is still processing after ' +
        `30 s, e.g. because its server stopped: "${KEY_STILL_PROCESSING_MESSAGE}"`,
    }),
  );
}
