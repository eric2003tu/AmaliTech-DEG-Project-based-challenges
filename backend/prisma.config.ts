import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI doesn't read .env by itself. Variables already set in the
// environment take precedence over the file.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Migrations need a direct connection: a pooler (Neon, PgBouncer) breaks
    // the advisory lock Prisma Migrate takes. Without one, DATABASE_URL is used.
    // Not env(): `prisma generate` runs on `npm install`, before either has to
    // be set. Commands that need the database report it missing.
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
  },
});
