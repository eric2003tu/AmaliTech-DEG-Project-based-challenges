import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './create-test-app.js';

describe('GET /idempotency-keys/:key (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const pay = (key: string) =>
    request(app.getHttpServer())
      .post('/process-payment')
      .set('Idempotency-Key', key)
      .send({ amount: 100, currency: 'GHS' });

  const lookUp = (key: string) =>
    request(app.getHttpServer()).get(
      `/idempotency-keys/${encodeURIComponent(key)}`,
    );

  it('answers 404 for a key no request has used', async () => {
    const res = await lookUp(randomUUID()).expect(404);

    expect(res.body.message).toBe(
      'No request has used this Idempotency-Key, or it has expired.',
    );
  });

  it('reports a key as processing, then as completed without exposing the saved body', async () => {
    const key = randomUUID();
    // Supertest sends a request once it is awaited: start this one now.
    const paying = pay(key)
      .expect(201)
      .then((res) => res);

    const processing = await vi.waitFor(async () => {
      const res = await lookUp(key);
      expect(res.status).toBe(200);
      return res;
    });
    expect(processing.body).toEqual({
      key,
      status: 'processing',
      createdAt: expect.any(String),
      completedAt: null,
      expiresAt: null,
      responseStatusCode: null,
    });

    await paying;
    const completed = await lookUp(key).expect(200);

    expect(completed.body).toEqual({
      key,
      status: 'completed',
      createdAt: processing.body.createdAt,
      completedAt: expect.any(String),
      expiresAt: expect.any(String),
      responseStatusCode: 201,
    });
    expect(Date.parse(completed.body.expiresAt)).toBeGreaterThan(
      Date.parse(completed.body.completedAt),
    );
  });

  it('finds a key that contains URL-reserved characters once it is encoded', async () => {
    const key = `shop/order?id=${randomUUID()}#1`;
    await pay(key).expect(201);

    const res = await lookUp(key).expect(200);

    expect(res.body).toMatchObject({ key, status: 'completed' });
  });
});
