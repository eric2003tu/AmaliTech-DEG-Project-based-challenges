import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { EnvironmentVariables } from '../config/environment.js';
import { PrismaClient } from '../generated/prisma/client.js';

/** The app's one Prisma client, and so its one PostgreSQL connection pool. */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    super({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
        connectionTimeoutMillis: 5_000,
      }),
      // Plain messages: the default format prints code frames into the logs.
      errorFormat: 'minimal',
    });
  }

  /** Fails at startup, not at the first payment, if the database is unreachable. */
  async onModuleInit(): Promise<void> {
    try {
      await this.$queryRaw`SELECT 1`;
    } catch (error) {
      this.logger.error(error instanceof Error ? error.message : String(error));
      const reason =
        error instanceof Error && 'code' in error ? String(error.code) : error;
      throw new Error(
        `Cannot reach the database in DATABASE_URL (${String(reason)}). ` +
          'Check that PostgreSQL is running and the URL, user and password are right.',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
