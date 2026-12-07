import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { IdempotencyKeysController } from './idempotency-keys.controller.js';
import { IdempotencyService } from './idempotency.service.js';
import { IdempotencyStore } from './idempotency.store.js';
import { PrismaIdempotencyStore } from './prisma-idempotency.store.js';

/**
 * Exactly-once processing for any route: import this module, then put
 * @Idempotent() on the route. Also serves GET /idempotency-keys/:key.
 */
@Module({
  imports: [PrismaModule],
  controllers: [IdempotencyKeysController],
  providers: [
    { provide: IdempotencyStore, useClass: PrismaIdempotencyStore },
    IdempotencyService,
  ],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
