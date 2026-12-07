import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import type { CompletedRecord } from '../src/idempotency/idempotency-record.js';
import { IdempotencyStore } from '../src/idempotency/idempotency.store.js';
import { PrismaIdempotencyStore } from '../src/idempotency/prisma-idempotency.store.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const saved = {
  statusCode: 201,
  // Key order on purpose not alphabetical: a replay must keep it.
  body: { transactionId: 'txn_1', status: 'succeeded', amount: 100 },
};

describe('PrismaIdempotencyStore (PostgreSQL)', () => {
  let moduleRef: TestingModule;
  let store: PrismaIdempotencyStore;
  let prisma: PrismaService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    await moduleRef.init();
    store = moduleRef.get<IdempotencyStore, PrismaIdempotencyStore>(
      IdempotencyStore,
    );
    prisma = moduleRef.get(PrismaService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const newKey = () => `store-test-${randomUUID()}`;

  /** Moves a completed key's expiry into the past. */
  const expire = (key: string) =>
    prisma.idempotencyKey.update({
      where: { key },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

  it('gives a key to exactly one of several concurrent claims', async () => {
    const key = newKey();

    const claims = await Promise.all(
      Array.from({ length: 5 }, () => store.claim(key, 'fp')),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    await expect(store.find(key)).resolves.toMatchObject({
      state: 'in_flight',
      fingerprint: 'fp',
    });
  });

  it('saves a response and returns it exactly as it was given', async () => {
    const key = newKey();
    await store.claim(key, 'fp');

    await store.complete(key, saved);
    const record = await store.find(key);

    expect(record).toMatchObject({ state: 'completed', fingerprint: 'fp' });
    // Compared as text: the key order must survive the round trip too.
    const { response } = record as CompletedRecord;
    expect(JSON.stringify(response)).toBe(JSON.stringify(saved));
  });

  it('frees an in-flight key on release, but never a completed one', async () => {
    const inFlight = newKey();
    const completed = newKey();
    await store.claim(inFlight, 'fp');
    await store.claim(completed, 'fp');
    await store.complete(completed, saved);

    await store.release(inFlight);
    await store.release(completed);

    await expect(store.find(inFlight)).resolves.toBeUndefined();
    await expect(store.find(completed)).resolves.toBeDefined();
  });

  it('treats an expired key as unused, and lets a new request claim it', async () => {
    const key = newKey();
    await store.claim(key, 'fp-old');
    await store.complete(key, saved);
    await expire(key);

    await expect(store.find(key)).resolves.toBeUndefined();
    await expect(store.claim(key, 'fp-new')).resolves.toBe(true);
    await expect(store.find(key)).resolves.toMatchObject({
      state: 'in_flight',
      fingerprint: 'fp-new',
    });
  });

  it('sweeps expired keys out of the table, and only those', async () => {
    const expired = newKey();
    const fresh = newKey();
    for (const key of [expired, fresh]) {
      await store.claim(key, 'fp');
      await store.complete(key, saved);
    }
    await expire(expired);

    await store.evictExpired();

    const left = await prisma.idempotencyKey.findMany({
      where: { key: { in: [expired, fresh] } },
      select: { key: true },
    });
    expect(left).toEqual([{ key: fresh }]);
  });
});
