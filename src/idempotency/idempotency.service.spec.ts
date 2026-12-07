import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { KEY_REUSED_MESSAGE } from './idempotency.constants.js';
import type { IdempotencyRecord, SavedResponse } from './idempotency-record.js';
import { IdempotencyService } from './idempotency.service.js';
import { IdempotencyStore } from './idempotency.store.js';

const TTL_MS = 60_000;
const charged: SavedResponse = {
  statusCode: 201,
  body: { message: 'Charged 100 GHS' },
};

/**
 * In-memory stand-in for PrismaIdempotencyStore, with the same contract.
 * Expiry is the store's job and is tested against PostgreSQL in
 * test/prisma-idempotency.store.e2e-spec.ts.
 */
class FakeIdempotencyStore extends IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();

  async claim(key: string, fingerprint: string): Promise<boolean> {
    if (this.records.has(key)) {
      return false;
    }
    this.records.set(key, {
      state: 'in_flight',
      fingerprint,
      createdAt: new Date(),
    });
    return true;
  }

  async find(key: string): Promise<IdempotencyRecord | undefined> {
    return this.records.get(key);
  }

  async complete(key: string, response: SavedResponse): Promise<void> {
    const { fingerprint, createdAt } = this.records.get(key)!;
    const completedAt = new Date();
    this.records.set(key, {
      state: 'completed',
      fingerprint,
      createdAt,
      completedAt,
      expiresAt: new Date(completedAt.getTime() + TTL_MS),
      response,
    });
  }

  async release(key: string): Promise<void> {
    if (this.records.get(key)?.state === 'in_flight') {
      this.records.delete(key);
    }
  }
}

/** A promise the test settles by hand, to hold a request "in flight". */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('IdempotencyService', () => {
  let service: IdempotencyService;

  beforeEach(() => {
    service = new IdempotencyService(new FakeIdempotencyStore());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs the operation for a new key and replays its response afterwards', async () => {
    const operation = vi.fn().mockResolvedValue(charged);

    const first = await service.execute('k', 'fp', operation);
    const retry = await service.execute('k', 'fp', operation);

    expect(first).toEqual({ response: charged, replayed: false });
    expect(retry).toEqual({ response: charged, replayed: true });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('rejects a key reused with a different request', async () => {
    const operation = vi.fn().mockResolvedValue(charged);
    await service.execute('k', 'fp-100-GHS', operation);

    const reuse = service.execute('k', 'fp-500-GHS', operation);

    await expect(reuse).rejects.toThrow(UnprocessableEntityException);
    await expect(reuse).rejects.toThrow(KEY_REUSED_MESSAGE);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('rejects a different request even while the first is in flight', async () => {
    const inFlight = deferred<SavedResponse>();
    const first = service.execute('k', 'fp-a', () => inFlight.promise);

    await expect(service.execute('k', 'fp-b', vi.fn())).rejects.toThrow(
      UnprocessableEntityException,
    );

    inFlight.resolve(charged);
    await first;
  });

  it('makes a concurrent duplicate wait for the in-flight request and share its result', async () => {
    vi.useFakeTimers();
    const inFlight = deferred<SavedResponse>();
    const operation = vi.fn(() => inFlight.promise);

    const first = service.execute('k', 'fp', operation);
    const duplicate = service.execute('k', 'fp', operation);
    await vi.advanceTimersByTimeAsync(500); // the duplicate polls meanwhile
    inFlight.resolve(charged);
    await vi.advanceTimersByTimeAsync(100);

    await expect(first).resolves.toEqual({
      response: charged,
      replayed: false,
    });
    await expect(duplicate).resolves.toEqual({
      response: charged,
      replayed: true,
    });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('frees the key when processing fails, so a retry runs again', async () => {
    const failure = new Error('card network unavailable');
    const operation = vi
      .fn<() => Promise<SavedResponse>>()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(charged);

    await expect(service.execute('k', 'fp', operation)).rejects.toBe(failure);
    const retry = await service.execute('k', 'fp', operation);

    expect(retry).toEqual({ response: charged, replayed: false });
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('lets a waiting duplicate take over when the first request fails', async () => {
    vi.useFakeTimers();
    const failure = new Error('card network unavailable');
    const inFlight = deferred<SavedResponse>();
    const operation = vi
      .fn<() => Promise<SavedResponse>>()
      .mockReturnValueOnce(inFlight.promise)
      .mockResolvedValueOnce(charged);

    const first = service.execute('k', 'fp', operation);
    const duplicate = service.execute('k', 'fp', operation);
    const firstFails = expect(first).rejects.toBe(failure);
    inFlight.reject(failure);
    await vi.advanceTimersByTimeAsync(100);

    await firstFails;
    await expect(duplicate).resolves.toEqual({
      response: charged,
      replayed: false,
    });
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('answers 409 when the first request is still running after 30 s', async () => {
    vi.useFakeTimers();
    const stuck = deferred<SavedResponse>();
    const first = service.execute('k', 'fp', () => stuck.promise);

    const duplicate = service.execute('k', 'fp', vi.fn());
    const gaveUp = expect(duplicate).rejects.toThrow(ConflictException);
    await vi.advanceTimersByTimeAsync(30_000);
    await gaveUp;

    stuck.resolve(charged);
    await first;
  });

  describe('getKeyStatus', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'));
    });

    it('reports an unknown key as not found', async () => {
      await expect(service.getKeyStatus('unknown')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('reports a key as processing while its first request runs', async () => {
      const inFlight = deferred<SavedResponse>();
      const first = service.execute('k', 'fp', () => inFlight.promise);
      await vi.advanceTimersByTimeAsync(0);

      await expect(service.getKeyStatus('k')).resolves.toEqual({
        key: 'k',
        status: 'processing',
        createdAt: '2026-12-07T12:00:00.000Z',
        completedAt: null,
        expiresAt: null,
        responseStatusCode: null,
      });

      inFlight.resolve(charged);
      await first;
    });

    it('reports a finished key as completed, with the status code retries get and when it expires', async () => {
      const inFlight = deferred<SavedResponse>();
      const first = service.execute('k', 'fp', () => inFlight.promise);
      await vi.advanceTimersByTimeAsync(2000);
      inFlight.resolve(charged);
      await first;

      await expect(service.getKeyStatus('k')).resolves.toEqual({
        key: 'k',
        status: 'completed',
        createdAt: '2026-12-07T12:00:00.000Z',
        completedAt: '2026-12-07T12:00:02.000Z',
        expiresAt: '2026-12-07T12:01:02.000Z',
        responseStatusCode: 201,
      });
    });
  });
});
