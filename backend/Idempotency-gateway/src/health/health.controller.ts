import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { HealthResponseDto } from './dto/health-response.dto.js';
import { ReadinessResponseDto } from './dto/readiness-response.dto.js';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('health')
  @ApiOperation({
    summary: 'Liveness check',
    description:
      'Answers 200 while the process is up. It checks no dependencies, ' +
      'because restarting the gateway would not fix the database: use ' +
      '/ready for that.',
  })
  @ApiOkResponse({ type: HealthResponseDto })
  live(): HealthResponseDto {
    return { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) };
  }

  @Get('ready')
  @ApiOperation({
    summary: 'Readiness check',
    description:
      'Answers 200 when the gateway can serve payments, i.e. PostgreSQL ' +
      'answers. A load balancer should only route traffic to ready instances.',
  })
  @ApiOkResponse({ type: ReadinessResponseDto })
  @ApiServiceUnavailableResponse({
    description: 'The database is unreachable.',
  })
  ready(): Promise<ReadinessResponseDto> {
    return this.health.checkReadiness();
  }
}
