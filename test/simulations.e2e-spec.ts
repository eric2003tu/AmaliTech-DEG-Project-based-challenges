import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { createTestApp } from './create-test-app.js';

describe('POST /simulations/duplicate-payments (e2e)', () => {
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

  const simulate = (body: object) =>
    request(app.getHttpServer())
      .post('/simulations/duplicate-payments')
      .send(body);

  it('sends identical copies at once: one charge, every other copy replayed', async () => {
    const res = await simulate({
      amount: 100,
      currency: 'GHS',
      copies: 5,
    }).expect(200);

    expect(res.body).toMatchObject({
      requests: 5,
      charged: 1,
      replayed: 4,
      failed: 0,
      noDoubleCharge: true,
    });
    expect(res.body.idempotencyKey).toMatch(/^sim-/);
    expect(res.body.transactionIds).toHaveLength(1);
    expect(res.body.responses).toHaveLength(5);
    expect(processSpy).toHaveBeenCalledTimes(1);
  });

  it('spreads copies over time: one charge, whether a copy waited or came after', async () => {
    const res = await simulate({
      amount: 20,
      currency: 'USD',
      copies: 3,
      intervalMs: 200,
    }).expect(200);

    expect(res.body).toMatchObject({
      charged: 1,
      replayed: 2,
      noDoubleCharge: true,
    });
    expect(processSpy).toHaveBeenCalledTimes(1);
  });

  it('replays a finished payment to every copy when its key is reused', async () => {
    const first = await simulate({
      amount: 100,
      currency: 'GHS',
      copies: 2,
    }).expect(200);

    const again = await simulate({
      amount: 100,
      currency: 'GHS',
      copies: 3,
      idempotencyKey: first.body.idempotencyKey,
    }).expect(200);

    expect(again.body).toMatchObject({
      charged: 0,
      replayed: 3,
      transactionIds: first.body.transactionIds,
      noDoubleCharge: true,
    });
  });

  it('reports every copy rejected when the key was used for another amount', async () => {
    const first = await simulate({
      amount: 100,
      currency: 'GHS',
      copies: 2,
    }).expect(200);

    const res = await simulate({
      amount: 500,
      currency: 'GHS',
      copies: 3,
      idempotencyKey: first.body.idempotencyKey,
    }).expect(200);

    expect(res.body).toMatchObject({
      charged: 0,
      replayed: 0,
      failed: 3,
      noDoubleCharge: true,
    });
    expect(res.body.responses[0]).toMatchObject({
      statusCode: 422,
      error: 'Idempotency key already used for a different request body.',
    });
  });

  it('rejects invalid test settings', async () => {
    await simulate({ amount: 100, currency: 'GHS', copies: 1 }).expect(400);
    await simulate({ amount: 100, currency: 'GHS', copies: 21 }).expect(400);
    await simulate({ amount: -5, currency: 'GHS' }).expect(400);
    expect(processSpy).not.toHaveBeenCalled();
  });
});
