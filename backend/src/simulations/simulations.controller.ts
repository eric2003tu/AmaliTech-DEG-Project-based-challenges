import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { DuplicatePaymentsReportDto } from './dto/duplicate-payments-report.dto.js';
import { SimulateDuplicatePaymentsDto } from './dto/simulate-duplicate-payments.dto.js';
import { SimulationsService } from './simulations.service.js';

@ApiTags('Simulations')
@Controller('simulations')
export class SimulationsController {
  constructor(private readonly simulations: SimulationsService) {}

  @Post('duplicate-payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Test duplicates: send one payment several times at once',
    description:
      'Sends `copies` identical requests (same Idempotency-Key, same body) ' +
      'to POST /process-payment, as a retrying client would, and reports ' +
      'every answer. Expected: one copy charged, the others replayed with ' +
      'the same transactionId, `noDoubleCharge: true`. The charge is real: ' +
      'it is recorded like any other payment.',
  })
  @ApiOkResponse({ type: DuplicatePaymentsReportDto })
  @ApiBadRequestResponse({ description: 'Invalid payment or test settings.' })
  sendDuplicatePayments(
    @Body() simulation: SimulateDuplicatePaymentsDto,
  ): Promise<DuplicatePaymentsReportDto> {
    return this.simulations.sendDuplicatePayments(simulation);
  }
}
