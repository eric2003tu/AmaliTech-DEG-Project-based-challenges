import { ApiProperty } from '@nestjs/swagger';

/** What the gateway answered to one of the copies. */
export class SimulatedResponseDto {
  @ApiProperty({ example: 1, description: 'Order in which it was sent.' })
  request: number;

  @ApiProperty({ example: 201 })
  statusCode: number;

  @ApiProperty({
    example: false,
    description:
      'The X-Cache-Hit header: `true` when the gateway replayed a saved ' +
      'response instead of charging.',
  })
  cacheHit: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'txn_0b6f1c5e-2f4a-4d7e-9c1a-3e8b7d2f6a10',
  })
  transactionId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'The error message, when the status is not 2xx.',
  })
  error: string | null;

  @ApiProperty({ example: 2051, description: 'Time until it was answered.' })
  durationMs: number;
}

export class DuplicatePaymentsReportDto {
  @ApiProperty({ example: 'sim-4b0b6a43-3f63-4d8e-a0a4-7a1d2f0c9e51' })
  idempotencyKey: string;

  @ApiProperty({ example: 5, description: 'Copies sent.' })
  requests: number;

  @ApiProperty({
    example: 1,
    description: 'Copies that ran the payment (2xx, X-Cache-Hit: false).',
  })
  charged: number;

  @ApiProperty({
    example: 4,
    description: 'Copies answered with the saved response (X-Cache-Hit: true).',
  })
  replayed: number;

  @ApiProperty({ example: 0, description: 'Copies answered with an error.' })
  failed: number;

  @ApiProperty({
    type: [String],
    example: ['txn_0b6f1c5e-2f4a-4d7e-9c1a-3e8b7d2f6a10'],
    description: 'Distinct transaction ids in the answers.',
  })
  transactionIds: string[];

  @ApiProperty({
    example: true,
    description:
      'At most one copy was charged and every answer carries the same ' +
      'transaction: the duplicates did not charge the customer again.',
  })
  noDoubleCharge: boolean;

  @ApiProperty({ example: 2063, description: 'Time for all copies.' })
  durationMs: number;

  @ApiProperty({ type: [SimulatedResponseDto] })
  responses: SimulatedResponseDto[];
}
