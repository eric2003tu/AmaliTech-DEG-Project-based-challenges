import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ReadinessResponseDto } from './dto/readiness-response.dto.js';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Ready means the database answers: every payment needs it. */
  async checkReadiness(): Promise<ReadinessResponseDto> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (error) {
      this.logger.error(
        'Readiness check failed: the database is unreachable',
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException('The database is unreachable.');
    }
    return { status: 'ok', database: 'up' };
  }
}
