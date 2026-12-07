import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CACHE_HIT_HEADER } from '../idempotency/idempotency.constants.js';
import { Idempotent } from '../idempotency/idempotent.decorator.js';
import { PaymentResponseDto } from './dto/payment-response.dto.js';
import { ProcessPaymentDto } from './dto/process-payment.dto.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Payments')
@Controller('process-payment')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  @Idempotent()
  @ApiOperation({
    summary: 'Charge a payment exactly once',
    description:
      'The first request with an Idempotency-Key is processed (about 2 s). ' +
      'Retries with the same key and body get the saved response at once, ' +
      'without charging again. A retry that arrives while the first request ' +
      'is still processing waits for it and gets the same result.',
  })
  @ApiCreatedResponse({
    type: PaymentResponseDto,
    description: 'Payment charged, or the saved response replayed.',
    headers: {
      [CACHE_HIT_HEADER]: {
        description:
          '`true` when this response was replayed from an earlier request.',
        schema: { type: 'string', enum: ['true', 'false'] },
      },
    },
  })
  @ApiBadRequestResponse({
    description:
      'Missing or malformed Idempotency-Key header, or an invalid payment body.',
  })
  process(@Body() payment: ProcessPaymentDto): Promise<PaymentResponseDto> {
    return this.payments.process(payment);
  }
}
