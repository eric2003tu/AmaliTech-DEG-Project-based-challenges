import { ApiProperty } from '@nestjs/swagger';

export class PaymentResponseDto {
  @ApiProperty({ example: 'txn_0b6f1c5e-2f4a-4d7e-9c1a-3e8b7d2f6a10' })
  transactionId: string;

  @ApiProperty({ enum: ['succeeded'], example: 'succeeded' })
  status: 'succeeded';

  @ApiProperty({ example: 'Charged 100 GHS' })
  message: string;

  @ApiProperty({ example: 100 })
  amount: number;

  @ApiProperty({ example: 'GHS' })
  currency: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-07T12:00:00.000Z' })
  processedAt: string;
}
