import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { createTestApp } from './create-test-app.js';

const payment = { amount: 100, currency: 'GHS' };

describe('POST /process-payment (e2e)', () => {
  let app: INestApplication<App>;
  let processSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(() => {
    processSpy = vi.spyOn(app.get(PaymentsService), 'process');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const pay = (key: string | undefined, body: object) => {
    const req = request(app.getHttpServer()).post('/process-payment');
    return (key === undefined ? req : req.set('Idempotency-Key', key)).send(
      body,
    );
  };

  it('processes a first payment and says what it charged', async () => {
    const res = await pay(randomUUID(), payment).expect(201);

    expect(res.headers['x-cache-hit']).toBe('false');
    expect(res.body).toMatchObject({
      status: 'succeeded',
      message: 'Charged 100 GHS',
      amount: 100,
      currency: 'GHS',
    });
    expect(res.body.transactionId).toMatch(/^txn_/);
  });

  it('replays the saved response to a retry, at once and without charging again', async () => {
    const key = randomUUID();
    const firstStartedAt = Date.now();
    const first = await pay(key, payment).expect(201);
    const firstMs = Date.now() - firstStartedAt;

    const retryStartedAt = Date.now();
    const retry = await pay(key, { currency: 'GHS', amount: 100 }).expect(201);
    const retryMs = Date.now() - retryStartedAt;

    // Relative, so the test holds against a remote database too.
    expect(retryMs).toBeLessThan(firstMs);
    expect(retry.headers['x-cache-hit']).toBe('true');
    expect(retry.body).toEqual(first.body);
    expect(processSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects the same key with a different body (422)', async () => {
    const key = randomUUID();
    await pay(key, payment).expect(201);

    const res = await pay(key, { amount: 500, currency: 'GHS' }).expect(422);

    expect(res.body.message).toBe(
      'Idempotency key already used for a different request body.',
    );
    expect(processSpy).toHaveBeenCalledTimes(1);
  });

  it('makes a duplicate that arrives mid-processing wait and return the same result', async () => {
    const key = randomUUID();

    const [a, b] = await Promise.all([pay(key, payment), pay(key, payment)]);

    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body).toEqual(b.body);
    expect([a.headers['x-cache-hit'], b.headers['x-cache-hit']].sort()).toEqual(
      ['false', 'true'],
    );
    expect(processSpy).toHaveBeenCalledTimes(1);
  });

  it('requires the Idempotency-Key header', async () => {
    const res = await pay(undefined, payment).expect(400);

    expect(res.body.message).toBe('Idempotency-Key header is required.');
    expect(processSpy).not.toHaveBeenCalled();
  });

  it('rejects an invalid body without burning the key', async () => {
    const key = randomUUID();

    await pay(key, { amount: -5, currency: 'ghs' }).expect(400);
    await pay(key, payment).expect(201);
  });
});
