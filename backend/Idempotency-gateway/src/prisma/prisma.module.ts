import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

/** Import this module wherever PrismaService is injected. */
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
