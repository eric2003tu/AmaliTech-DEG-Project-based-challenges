import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { IdempotencyKeyStatusDto } from './dto/idempotency-key-status.dto.js';
import {
  KEY_REUSED_MESSAGE,
  KEY_STILL_PROCESSING_MESSAGE,
} from './idempotency.constants.js';
import type { SavedResponse } from './idempotency-record.js';
import { IdempotencyStore } from './idempotency.store.js';

/** How often a duplicate checks whether the first request has finished. */
const POLL_INTERVAL_MS = 100;

/** How long a duplicate waits for the first request before answering 409. */
const MAX_WAIT_MS = 30_000;

export interface IdempotentOutcome {
  response: SavedResponse;
  /** `true` when the response came from the store instead of this request. */
  replayed: boolean;
}

/**
 * Runs an operation at most once per idempotency key.
 *
 * - New key: claim it, run the operation, save its response.
 * - Known key, same fingerprint: replay the saved response; if the first
 *   request is still running, wait for it and replay its result.
 * - Known key, different fingerprint: reject with 422.
 * - The operation fails: free the key. A later retry, or a duplicate that was
 *   waiting, then runs the operation itself.
 */
@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(private readonly store: IdempotencyStore) {}

  async execute(
    key: string,
    fingerprint: string,
    operation: () => Promise<SavedResponse>,
  ): Promise<IdempotentOutcome> {
    const giveUpAt = Date.now() + MAX_WAIT_MS;
    let waiting = false;
    let claimed = await this.store.claim(key, fingerprint);

    // The key is taken: replay its response, reject it, or wait for it.
    while (!claimed) {
      const record = await this.store.find(key);
      if (!record) {
        // Freed since (its request failed, or it expired): try to claim it.
        claimed = await this.store.claim(key, fingerprint);
        continue;
      }

      if (record.fingerprint !== fingerprint) {
        this.logger.warn(`Key "${key}" reused with a different request body`);
        throw new UnprocessableEntityException(KEY_REUSED_MESSAGE);
      }

      if (record.state === 'completed') {
        this.logger.log(`Key "${key}" already processed; replaying it`);
        return { response: record.response, replayed: true };
      }

      if (!waiting) {
        this.logger.log(`Key "${key}" is in flight; waiting for its result`);
        waiting = true;
      }
      if (Date.now() >= giveUpAt) {
        throw new ConflictException(KEY_STILL_PROCESSING_MESSAGE);
      }
      await delay(POLL_INTERVAL_MS);
    }

    return { response: await this.run(key, operation), replayed: false };
  }

  /** Describes a key's state, without its saved response body. */
  async getKeyStatus(key: string): Promise<IdempotencyKeyStatusDto> {
    const record = await this.store.find(key);
    if (!record) {
      throw new NotFoundException(
        'No request has used this Idempotency-Key, or it has expired.',
      );
    }

    const createdAt = record.createdAt.toISOString();
    if (record.state === 'in_flight') {
      return {
        key,
        status: 'processing',
        createdAt,
        completedAt: null,
        expiresAt: null,
        responseStatusCode: null,
      };
    }

    return {
      key,
      status: 'completed',
      createdAt,
      completedAt: record.completedAt.toISOString(),
      expiresAt: record.expiresAt.toISOString(),
      responseStatusCode: record.response.statusCode,
    };
  }

  private async run(
    key: string,
    operation: () => Promise<SavedResponse>,
  ): Promise<SavedResponse> {
    let response: SavedResponse;
    try {
      response = await operation();
    } catch (error) {
      await this.store.release(key);
      throw error;
    }

    await this.store.complete(key, response);
    return response;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
