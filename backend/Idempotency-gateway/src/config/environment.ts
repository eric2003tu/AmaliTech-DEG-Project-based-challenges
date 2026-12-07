// Field types (design:type) drive the conversion below; load the polyfill
// first, so this file also works outside Nest, e.g. in its unit test.
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { IsInt, Matches, Max, Min, validateSync } from 'class-validator';

/**
 * Every setting the app reads, with its default if it has one. Validated once
 * at startup, so a bad value stops the app at boot, not at the first request.
 */
export class EnvironmentVariables {
  /** PostgreSQL connection string. Required: there is no default database. */
  @Matches(/^postgres(ql)?:\/\/\S+$/, {
    message:
      'DATABASE_URL must be a PostgreSQL connection string, e.g. ' +
      'postgresql://postgres:password@localhost:5432/idempotency_gateway',
  })
  DATABASE_URL: string;

  @IsInt()
  @Min(1)
  @Max(65_535)
  PORT: number = 3000;

  /** Simulated time the payment provider takes to charge a card. */
  @IsInt()
  @Min(0)
  PAYMENT_PROCESSING_DELAY_MS: number = 2000;

  /** How long a completed idempotency key is remembered (default: 24 hours). */
  @IsInt()
  @Min(1)
  IDEMPOTENCY_KEY_TTL_SECONDS: number = 86_400;
}

export function validateEnvironment(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const environment = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(environment);

  if (errors.length > 0) {
    const details = errors
      .flatMap((error) => Object.values(error.constraints ?? {}))
      .join('\n  - ');
    throw new Error(`Invalid environment configuration:\n  - ${details}`);
  }

  return environment;
}
