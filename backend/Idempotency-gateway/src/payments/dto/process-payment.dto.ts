import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive, Matches } from 'class-validator';

export class ProcessPaymentDto {
  @ApiProperty({
    description: 'Amount to charge in major units, up to 2 decimal places.',
    example: 100,
    minimum: 0.01,
  })
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @IsPositive()
  amount: number;

  @ApiProperty({
    description: 'ISO 4217 currency code, uppercase.',
    example: 'GHS',
    pattern: '^[A-Z]{3}$',
  })
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency must be a 3-letter uppercase ISO 4217 code, e.g. GHS',
  })
  currency: string;
}
