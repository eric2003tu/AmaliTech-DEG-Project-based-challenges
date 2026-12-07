export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** 1 to 255 visible ASCII characters: fits UUIDs and most key formats. */
export const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,255}$/;

/** Set on every idempotent response: `true` when it was replayed from the store. */
export const CACHE_HIT_HEADER = 'X-Cache-Hit';

export const KEY_REUSED_MESSAGE =
  'Idempotency key already used for a different request body.';

export const KEY_STILL_PROCESSING_MESSAGE =
  'A request with this Idempotency-Key is still being processed. Retry later.';
