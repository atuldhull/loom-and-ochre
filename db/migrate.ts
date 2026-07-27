import { migrate } from 'drizzle-orm/neon-serverless/migrator';

import { dbUnpooled, pools } from './client';

/**
 * The migration runner: `pnpm db:migrate`. Applies db/migrations/* in journal order, on the
 * unpooled connection (DDL through PgBouncer is asking for trouble). A migration that fails
 * must not exit 0 — CI treats a zero exit as "schema is current".
 */
try {
  await migrate(dbUnpooled, { migrationsFolder: './db/migrations' });
  console.log('migrations: schema is current.');
} catch (error) {
  console.error('migrations: FAILED —', error);
  process.exitCode = 1;
} finally {
  await pools.poolUnpooled.end();
  await pools.pool.end();
}
