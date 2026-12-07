import { fingerprintRequest } from './request-fingerprint.js';

describe('fingerprintRequest', () => {
  const path = '/process-payment';

  it('ignores the order of keys, at every level', () => {
    const a = { amount: 100, currency: 'GHS', meta: { x: 1, y: [2, 3] } };
    const b = { meta: { y: [2, 3], x: 1 }, currency: 'GHS', amount: 100 };

    expect(fingerprintRequest('POST', path, a)).toBe(
      fingerprintRequest('POST', path, b),
    );
  });

  it('changes when any value changes', () => {
    expect(
      fingerprintRequest('POST', path, { amount: 100, currency: 'GHS' }),
    ).not.toBe(
      fingerprintRequest('POST', path, { amount: 500, currency: 'GHS' }),
    );
  });

  it('changes with the endpoint, so a key is bound to one route', () => {
    const body = { amount: 100, currency: 'GHS' };

    expect(fingerprintRequest('POST', path, body)).not.toBe(
      fingerprintRequest('POST', '/refunds', body),
    );
  });
});
