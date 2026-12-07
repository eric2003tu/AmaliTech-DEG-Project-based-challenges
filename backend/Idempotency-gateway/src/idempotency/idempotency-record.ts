/** The part of an HTTP response that is saved for a key and replayed to retries. */
export interface SavedResponse {
  statusCode: number;
  body: unknown;
}

/** The first request with this key is still being processed. */
export interface InFlightRecord {
  state: 'in_flight';
  fingerprint: string;
  /** When the first request with this key arrived. */
  createdAt: Date;
}

/** The first request finished; its response is replayed until `expiresAt`. */
export interface CompletedRecord {
  state: 'completed';
  fingerprint: string;
  /** When the first request with this key arrived. */
  createdAt: Date;
  /** When the first request finished. */
  completedAt: Date;
  /** After this time the key is forgotten and can be used again. */
  expiresAt: Date;
  response: SavedResponse;
}

export type IdempotencyRecord = InFlightRecord | CompletedRecord;
