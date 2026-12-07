import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/environment.js';
import { type IdempotencyKey, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { IdempotencyRecord, SavedResponse } from './idempotency-record.js';
import { IdempotencyStore } from './idempotency.store.js';

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Keeps idempotency records in PostgreSQL (table `idempotency_keys`), so they
 * survive restarts and are shared by every instance of the gateway.
 *
 * Completed keys expire after IDEMPOTENCY_KEY_TTL_SECONDS, and a sweep deletes
 * expired rows every minute.
 */
@Injectable()
export class PrismaIdempotencyStore
  extends IdempotencyStore
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaIdempotencyStore.name);
  private readonly ttlMs: number;
  private sweeper?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    super();
    this.ttlMs =
      config.get('IDEMPOTENCY_KEY_TTL_SECONDS', { infer: true }) * 1000;
  }

  onModuleInit(): void {
    // unref(): the sweep alone never keeps the process alive.
    this.sweeper = setInterval(
      () => void this.sweep(),
      SWEEP_INTERVAL_MS,
    ).unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.sweeper);
  }

  async claim(key: string, fingerprint: string): Promise<boolean> {
    const now = new Date();
    // One atomic statement, one round trip: insert the key, or take over its
    // record if that has expired. A key in use is left alone (0 rows). The
    // primary key decides between concurrent claims, on one instance or many.
    // Raw SQL because Prisma's upsert can't make the update conditional.
    const claimed = await this.prisma.$executeRaw`
      INSERT INTO idempotency_keys (key, fingerprint, status, created_at)
      VALUES (${key}, ${fingerprint}, 'PROCESSING', ${now})
      ON CONFLICT (key) DO UPDATE SET
        fingerprint = EXCLUDED.fingerprint,
        status = 'PROCESSING',
        response_status_code = NULL,
        response_body = NULL,
        created_at = EXCLUDED.created_at,
        completed_at = NULL,
        expires_at = NULL
      WHERE idempotency_keys.status = 'COMPLETED'
        AND idempotency_keys.expires_at <= ${now}`;
    return claimed === 1;
  }

  async find(key: string): Promise<IdempotencyRecord | undefined> {
    const row = await this.prisma.idempotencyKey.findUnique({
      where: { key },
    });
    if (!row || isExpired(row, new Date())) {
      return undefined;
    }
    return toRecord(row);
  }

  async complete(key: string, response: SavedResponse): Promise<void> {
    const completedAt = new Date();
    await this.prisma.idempotencyKey.update({
      where: { key },
      data: {
        status: 'COMPLETED',
        responseStatusCode: response.statusCode,
        responseBody: toJsonColumn(response.body),
        completedAt,
        expiresAt: new Date(completedAt.getTime() + this.ttlMs),
      },
    });
  }

  async release(key: string): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({
      where: { key, status: 'PROCESSING' },
    });
  }

  /** Deletes every expired record and returns how many were removed. */
  async evictExpired(): Promise<number> {
    const { count } = await this.prisma.idempotencyKey.deleteMany({
      where: expiredBy(new Date()),
    });
    if (count > 0) {
      this.logger.debug(`Evicted ${count} expired idempotency key(s)`);
    }
    return count;
  }

  private async sweep(): Promise<void> {
    try {
      await this.evictExpired();
    } catch (error) {
      this.logger.error(
        'Could not evict expired idempotency keys',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

function expiredBy(now: Date): Prisma.IdempotencyKeyWhereInput {
  return { status: 'COMPLETED', expiresAt: { lte: now } };
}

function isExpired(row: IdempotencyKey, now: Date): boolean {
  return (
    row.status === 'COMPLETED' && row.expiresAt !== null && row.expiresAt <= now
  );
}

function toRecord(row: IdempotencyKey): IdempotencyRecord {
  if (row.status === 'PROCESSING') {
    return {
      state: 'in_flight',
      fingerprint: row.fingerprint,
      createdAt: row.createdAt,
    };
  }

  // complete() writes these columns together with the COMPLETED status.
  return {
    state: 'completed',
    fingerprint: row.fingerprint,
    createdAt: row.createdAt,
    completedAt: row.completedAt!,
    expiresAt: row.expiresAt!,
    response: {
      statusCode: row.responseStatusCode!,
      body: row.responseBody ?? undefined,
    },
  };
}

/** A handler that returned nothing is saved as SQL NULL. */
function toJsonColumn(
  body: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  return body === undefined || body === null
    ? Prisma.DbNull
    : (body as Prisma.InputJsonValue);
}
