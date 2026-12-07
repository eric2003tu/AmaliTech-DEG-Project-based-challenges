import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CACHE_HIT_HEADER } from './idempotency/idempotency.constants.js';

/** Request handling shared by main.ts and the e2e tests. */
export function configureApp(app: INestApplication): void {
  // Every endpoint is public, from any website too. The API uses no cookies
  // or other credentials, so allowing every origin exposes nothing. Browsers
  // may send Idempotency-Key (request headers are allowed as asked), and
  // X-Cache-Hit must be exposed for browser code to read it.
  app.enableCors({
    origin: '*',
    exposedHeaders: [CACHE_HIT_HEADER],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
}

/** Serves Swagger UI at /docs and the OpenAPI JSON at /docs-json. */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Idempotency Gateway')
    .setDescription(
      'FinSafe "Pay-Once" API: every payment is processed exactly once, ' +
        'however many times the client retries it.',
    )
    .setVersion('1.0.0')
    .addTag('Payments', 'Charge payments exactly once.')
    .addTag(
      'Idempotency Keys',
      'See what the gateway remembers about an Idempotency-Key.',
    )
    .addTag(
      'Health',
      'Liveness and readiness probes for load balancers and orchestrators.',
    )
    .addTag(
      'Simulations',
      'Test the idempotency layer: send duplicates of a payment at once.',
    )
    .build();

  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );
}
