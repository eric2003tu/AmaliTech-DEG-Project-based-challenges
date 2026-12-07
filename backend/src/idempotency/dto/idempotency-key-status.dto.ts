import { ApiProperty } from '@nestjs/swagger';

export const IDEMPOTENCY_KEY_STATES = ['processing', 'completed'] as const;
export type IdempotencyKeyState = (typeof IDEMPOTENCY_KEY_STATES)[number];

/**
 * What the gateway knows about an Idempotency-Key. It never includes the saved
 * response body: a client gets that by retrying the original request.
 */
export class IdempotencyKeyStatusDto {
  @ApiProperty({ example: 'order-1001-payment' })
  key: string;

  @ApiProperty({
    enum: IDEMPOTENCY_KEY_STATES,
    example: 'completed',
    description:
      '`processing` while the first request with this key is still running; ' +
      '`completed` once its response is saved and will be replayed to retries.',
  })
  status: IdempotencyKeyState;

  @ApiProperty({
    format: 'date-time',
    example: '2026-12-07T12:00:00.000Z',
    description: 'When the first request with this key arrived.',
  })
  createdAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: '2026-12-07T12:00:02.004Z',
    description: 'When processing finished; `null` while processing.',
  })
  completedAt: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: '2026-12-08T12:00:02.004Z',
    description:
      'When the key will be forgotten and can be used for a new request; ' +
      '`null` while processing, because in-flight keys never expire.',
  })
  expiresAt: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 201,
    description:
      'Status code a retry with this key will receive; `null` while processing.',
  })
  responseStatusCode: number | null;
}
