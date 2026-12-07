import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './create-test-app.js';

/** A website on another domain, calling the API from the browser. */
const ORIGIN = 'https://shop.example.com';
const payment = { amount: 10, currency: 'GHS' };

describe('Public access (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const call = (method: 'get' | 'post', path: string) =>
    request(app.getHttpServer())[method](path).set('Origin', ORIGIN);

  it('serves every endpoint to anyone, with no credentials, from any origin', async () => {
    const responses = [
      await call('post', '/process-payment')
        .set('Idempotency-Key', randomUUID())
        .send(payment)
        .expect(201),
      await call('get', `/idempotency-keys/${randomUUID()}`).expect(404),
      await call('post', '/simulations/duplicate-payments')
        .send({ ...payment, copies: 2 })
        .expect(200),
      await call('get', '/health').expect(200),
      await call('get', '/ready').expect(200),
      await call('get', '/docs-json').expect(200),
    ];

    for (const response of responses) {
      expect(response.headers['access-control-allow-origin']).toBe('*');
    }
  });

  it('lets a browser send the Idempotency-Key header (CORS preflight)', async () => {
    const preflight = await request(app.getHttpServer())
      .options('/process-payment')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,idempotency-key')
      .expect(204);

    expect(preflight.headers['access-control-allow-origin']).toBe('*');
    expect(preflight.headers['access-control-allow-methods']).toContain('POST');
    expect(preflight.headers['access-control-allow-headers']).toBe(
      'content-type,idempotency-key',
    );
  });

  it('lets browser code read X-Cache-Hit', async () => {
    const res = await call('post', '/process-payment')
      .set('Idempotency-Key', randomUUID())
      .send(payment)
      .expect(201);

    expect(res.headers['access-control-expose-headers']).toBe('X-Cache-Hit');
  });
});
