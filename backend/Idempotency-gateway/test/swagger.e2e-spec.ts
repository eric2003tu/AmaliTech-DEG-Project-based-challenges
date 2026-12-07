import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './create-test-app.js';

interface OpenApiDocument {
  paths: Record<string, Record<string, unknown>>;
}

describe('Swagger document (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents every endpoint', async () => {
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);

    const { paths } = res.body as OpenApiDocument;
    const operations = Object.entries(paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );

    expect(operations.sort()).toEqual([
      'GET /health',
      'GET /idempotency-keys/{key}',
      'GET /ready',
      'POST /process-payment',
      'POST /simulations/duplicate-payments',
    ]);
  });

  it('serves the Swagger UI', async () => {
    await request(app.getHttpServer()).get('/docs').expect(200);
  });
});
