import { Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  CACHE_HIT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
} from '../idempotency/idempotency.constants.js';
import type {
  DuplicatePaymentsReportDto,
  SimulatedResponseDto,
} from './dto/duplicate-payments-report.dto.js';
import type { SimulateDuplicatePaymentsDto } from './dto/simulate-duplicate-payments.dto.js';

/**
 * Sends duplicates of one payment through the gateway's own HTTP endpoint,
 * exactly as a retrying client would, and reports what came back. It lets
 * anyone test the idempotency layer from Swagger UI, which can only send one
 * request at a time.
 */
@Injectable()
export class SimulationsService {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  async sendDuplicatePayments({
    amount,
    currency,
    copies,
    intervalMs,
    idempotencyKey,
  }: SimulateDuplicatePaymentsDto): Promise<DuplicatePaymentsReportDto> {
    const key = idempotencyKey ?? `sim-${randomUUID()}`;
    const url = `${this.ownBaseUrl()}/process-payment`;
    const body = JSON.stringify({ amount, currency });

    const startedAt = performance.now();
    const responses = await Promise.all(
      Array.from({ length: copies }, async (_, index) => {
        await sleep(index * intervalMs);
        return sendPayment(url, key, body, index + 1);
      }),
    );

    const succeeded = responses.filter(({ statusCode }) =>
      isSuccess(statusCode),
    );
    const charged = succeeded.filter(({ cacheHit }) => !cacheHit).length;
    const transactionIds = [
      ...new Set(succeeded.flatMap(({ transactionId }) => transactionId ?? [])),
    ];

    return {
      idempotencyKey: key,
      requests: copies,
      charged,
      replayed: succeeded.length - charged,
      failed: responses.length - succeeded.length,
      transactionIds,
      noDoubleCharge: charged <= 1 && transactionIds.length <= 1,
      durationMs: Math.round(performance.now() - startedAt),
      responses,
    };
  }

  /** This server, as seen from inside the process. */
  private ownBaseUrl(): string {
    const server = this.adapterHost.httpAdapter.getHttpServer() as {
      address(): AddressInfo | string | null;
    };
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('The HTTP server is not listening on a TCP port.');
    }
    return `http://127.0.0.1:${address.port}`;
  }
}

async function sendPayment(
  url: string,
  key: string,
  body: string,
  request: number,
): Promise<SimulatedResponseDto> {
  const startedAt = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [IDEMPOTENCY_KEY_HEADER]: key,
    },
    body,
  });
  // Every gateway answer is JSON; an empty object keeps the report going if not.
  const payload = (await response.json().catch(() => ({}))) as {
    transactionId?: unknown;
    message?: unknown;
  };

  return {
    request,
    statusCode: response.status,
    cacheHit: response.headers.get(CACHE_HIT_HEADER) === 'true',
    transactionId:
      typeof payload.transactionId === 'string' ? payload.transactionId : null,
    error: isSuccess(response.status) ? null : String(payload.message),
    durationMs: Math.round(performance.now() - startedAt),
  };
}

function isSuccess(statusCode: number): boolean {
  return statusCode >= 200 && statusCode < 300;
}
