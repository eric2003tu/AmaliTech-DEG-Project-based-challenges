import type { IdempotencyRecord, SavedResponse } from './idempotency-record.js';

/**
 * Where idempotency records are kept, and the injection token for them.
 * IdempotencyModule binds PrismaIdempotencyStore (PostgreSQL); unit tests bind
 * an in-memory fake.
 *
 * An expired key counts as unused everywhere: `find` doesn't return it and
 * `claim` succeeds on it. In-flight keys never expire.
 */
export abstract class IdempotencyStore {
  /**
   * Records `key` as in flight for a new request. Atomic: when several
   * requests claim the same key at once, exactly one gets `true`.
   */
  abstract claim(key: string, fingerprint: string): Promise<boolean>;

  abstract find(key: string): Promise<IdempotencyRecord | undefined>;

  /** Saves the response of the key's request, to replay until the key expires. */
  abstract complete(key: string, response: SavedResponse): Promise<void>;

  /** Frees an in-flight key whose request failed, so it can be claimed again. */
  abstract release(key: string): Promise<void>;
}
