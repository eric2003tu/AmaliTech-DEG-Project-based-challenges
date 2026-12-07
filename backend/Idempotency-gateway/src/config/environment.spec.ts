import { validateEnvironment } from './environment.js';

const required = {
  DATABASE_URL: 'postgresql://user:password@localhost:5432/gateway',
};

describe('validateEnvironment', () => {
  it('applies the defaults', () => {
    expect(validateEnvironment(required)).toMatchObject({
      PORT: 3000,
      PAYMENT_PROCESSING_DELAY_MS: 2000,
      IDEMPOTENCY_KEY_TTL_SECONDS: 86_400,
    });
  });

  it('converts numbers from their text form', () => {
    expect(validateEnvironment({ ...required, PORT: '8080' }).PORT).toBe(8080);
  });

  it('rejects a value out of range', () => {
    expect(() => validateEnvironment({ ...required, PORT: '70000' })).toThrow(
      'PORT must not be greater than 65535',
    );
  });

  it('requires a PostgreSQL DATABASE_URL', () => {
    expect(() => validateEnvironment({})).toThrow(
      'DATABASE_URL must be a PostgreSQL connection string',
    );
  });
});
