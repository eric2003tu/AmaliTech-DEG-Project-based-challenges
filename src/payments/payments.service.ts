import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { EnvironmentVariables } from '../config/environment.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PaymentResponseDto } from './dto/payment-response.dto.js';
import type { ProcessPaymentDto } from './dto/process-payment.dto.js';

/**
 * Charges payments and records each one in the `payments` table. It knows
 * nothing about idempotency: the idempotency layer in front of the route
 * guarantees this runs once per key.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly processingDelayMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.processingDelayMs = config.get('PAYMENT_PROCESSING_DELAY_MS', {
      infer: true,
    });
  }

  async process({
    amount,
    currency,
  }: ProcessPaymentDto): Promise<PaymentResponseDto> {
    this.logger.log(`Charging ${amount} ${currency}`);

    // Stands in for the round trip to the card network.
    await sleep(this.processingDelayMs);

    const payment = await this.prisma.payment.create({
      data: { id: `txn_${randomUUID()}`, amount, currency },
    });
    this.logger.log(`Charged ${amount} ${currency} (${payment.id})`);

    return {
      transactionId: payment.id,
      status: 'succeeded',
      message: `Charged ${amount} ${currency}`,
      amount,
      currency,
      processedAt: payment.createdAt.toISOString(),
    };
  }
}
