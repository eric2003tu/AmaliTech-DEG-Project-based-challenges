import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { defer, lastValueFrom, map, Observable } from 'rxjs';
import {
  CACHE_HIT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_KEY_PATTERN,
} from './idempotency.constants.js';
import { IdempotencyService } from './idempotency.service.js';
import { fingerprintRequest } from './request-fingerprint.js';

/**
 * The HTTP side of idempotency. Reads the Idempotency-Key header, fingerprints
 * the request and lets IdempotencyService decide whether the route handler
 * runs or a saved response is replayed. Every response carries X-Cache-Hit.
 *
 * Apply it with the @Idempotent() decorator.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: IdempotencyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const key = readIdempotencyKey(request);
    const fingerprint = fingerprintRequest(
      request.method,
      request.path,
      request.body,
    );

    return defer(() =>
      this.idempotency.execute(key, fingerprint, async () => {
        const body: unknown = await lastValueFrom(next.handle());
        return { statusCode: response.statusCode, body };
      }),
    ).pipe(
      map(({ response: saved, replayed }) => {
        response.status(saved.statusCode);
        response.setHeader(CACHE_HIT_HEADER, String(replayed));
        return saved.body;
      }),
    );
  }
}

function readIdempotencyKey(request: Request): string {
  const key = request.header(IDEMPOTENCY_KEY_HEADER);

  if (key === undefined) {
    throw new BadRequestException(
      `${IDEMPOTENCY_KEY_HEADER} header is required.`,
    );
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new BadRequestException(
      `${IDEMPOTENCY_KEY_HEADER} must be 1-255 visible ASCII characters.`,
    );
  }
  return key;
}
