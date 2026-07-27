import { env } from '@repo/env';
import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit is a devtool: `pnpm db:generate` diffs db/schema against the last snapshot and
 * emits a plain-SQL migration into db/migrations. `drizzle-kit push` is banned (canon: plain,
 * readable, reviewable SQL migrations only) — there is deliberately no db:push script.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema/index.ts',
  out: './db/migrations',
  dbCredentials: { url: env.DATABASE_URL_UNPOOLED },
});
