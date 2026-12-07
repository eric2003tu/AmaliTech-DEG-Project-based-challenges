import { ApiProperty } from '@nestjs/swagger';

export class HealthResponseDto {
  @ApiProperty({ enum: ['ok'], example: 'ok' })
  status: 'ok';

  @ApiProperty({
    example: 3600,
    description: 'Seconds since the process started.',
  })
  uptimeSeconds: number;
}
