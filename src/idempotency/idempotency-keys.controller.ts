import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { IdempotencyKeyStatusDto } from './dto/idempotency-key-status.dto.js';
import { IdempotencyService } from './idempotency.service.js';

@ApiTags('Idempotency Keys')
@Controller('idempotency-keys')
export class IdempotencyKeysController {
  constructor(private readonly idempotency: IdempotencyService) {}

  @Get(':key')
  @ApiOperation({
    summary: 'Look up an idempotency key',
    description:
      'Tells a client whether a key is unused (404), still processing, or ' +
      'completed, e.g. to decide whether to retry after a timeout. The saved ' +
      'response body is never returned here: retry the original request with ' +
      'the same key and body to receive it.',
  })
  @ApiParam({
    name: 'key',
    description: 'The Idempotency-Key header value of the original request.',
    example: 'order-1001-payment',
  })
  @ApiOkResponse({ type: IdempotencyKeyStatusDto })
  @ApiNotFoundResponse({
    description: 'No request has used this key, or it has expired.',
  })
  getStatus(@Param('key') key: string): Promise<IdempotencyKeyStatusDto> {
    return this.idempotency.getKeyStatus(key);
  }
}
