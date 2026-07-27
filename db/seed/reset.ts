import { env } from '@repo/env';

/**
 * `pnpm db:reset` — drop the schema, replay every migration. It does NOT seed.
 *
 * NOT `TRUNCATE`, for two reasons that both bite (phase 06a §2.7): (a) the Setting rows —
 * including `humanCodePrefix`, which the seed reads — are inserted by migration 0009, which
 * the journal already records as applied, so a truncate deletes them forever; (b) truncating
 * the journal instead makes the migrations re-run against tables that still exist, and they
 * fail. Dropping the schema puts the database back at genuinely empty and every migration
 * replays cleanly, sequences included. The drizzle journal lives in the `drizzle` schema, so
 * it is dropped too — otherwise the replay would be a recorded no-op.
 *
 * THE GUARD, before anything is touched: refuse (exit 1, nothing written) unless BOTH
 * NODE_ENV !== 'production' AND (the DATABASE_URL_UNPOOLED host is local OR the explicit
 * opt-in DB_RESET_ALLOWED === 'true' is set). "Looks like a dev branch" is not a check a
 * script can make — an explicit opt-in is.
 */

const host = new URL(env.DATABASE_URL_UNPOOLED).hostname;
const isLocalHost = host === 'localhost' || host === '127.0.0.1';

if (env.NODE_ENV === 'production') {
  console.error('db:reset refused: NODE_ENV is production. Nothing was touched.');
  process.exit(1);
}
if (!isLocalHost && env.DB_RESET_ALLOWED !== 'true') {
  console.error(
    `db:reset refused: DATABASE_URL_UNPOOLED points at "${host}" (not local) and ` +
      'DB_RESET_ALLOWED=true is not set. Nothing was touched.',
  );
  process.exit(1);
}

// Imported only AFTER the guard: the refusal path never constructs a database client.
const [{ dbUnpooled, pools }, { sql }, { migrate }] = await Promise.all([
  import('../client'),
  import('drizzle-orm'),
  import('drizzle-orm/neon-serverless/migrator'),
]);

try {
  await dbUnpooled.execute(sql`DROP SCHEMA IF EXISTS "public" CASCADE`);
  await dbUnpooled.execute(sql`DROP SCHEMA IF EXISTS "drizzle" CASCADE`);
  await dbUnpooled.execute(sql`CREATE SCHEMA "public"`);
  // Same folder the `db:migrate` runner uses; both scripts run from the repo root.
  await migrate(dbUnpooled, { migrationsFolder: './db/migrations' });
  console.log('reset: schema dropped and every migration replayed.');
} catch (error) {
  console.error('reset: FAILED —', error);
  process.exitCode = 1;
} finally {
  await pools.poolUnpooled.end();
  await pools.pool.end();
}
