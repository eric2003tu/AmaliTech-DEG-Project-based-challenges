import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, Matches, Max, Min, ValidateIf } from 'class-validator';
import { IDEMPOTENCY_KEY_PATTERN } from '../../idempotency/idempotency.constants.js';
import { ProcessPaymentDto } from '../../payments/dto/process-payment.dto.js';

/** One payment (amount, currency) and how to send its duplicates. */
export class SimulateDuplicatePaymentsDto extends ProcessPaymentDto {
  @ApiPropertyOptional({
    description: 'How many identical requests to send.',
    minimum: 2,
    maximum: 20,
    default: 5,
  })
  @IsInt()
  @Min(2)
  @Max(20)
  copies: number = 5;

  @ApiPropertyOptional({
    description:
      'Milliseconds between two sends. 0 sends every copy at once. With ' +
      'e.g. 800, some copies arrive while the first one is processing and ' +
      'some after it has finished.',
    minimum: 0,
    maximum: 5000,
    default: 0,
  })
  @IsInt()
  @Min(0)
  @Max(5000)
  intervalMs: number = 0;

  @ApiPropertyOptional({
    description:
      'Idempotency-Key for every copy. Leave it out to use a new one. Reuse ' +
      'a key from an earlier test to see a finished payment replayed, or send ' +
      'a different amount with it to see every copy rejected with 422.',
    example: 'order-1001',
    maxLength: 255,
  })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(IDEMPOTENCY_KEY_PATTERN, {
    message: 'idempotencyKey must be 1-255 visible ASCII characters',
  })
  idempotencyKey?: string;
}
