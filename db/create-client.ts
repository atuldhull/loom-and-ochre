import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from 'ws';

import * as schema from './schema/index';

/**
 * THE ONLY FILE IN THE REPOSITORY THAT CONSTRUCTS A `Pool` (phase 3's rule, preserved).
 *
 * It takes its connection strings as an ARGUMENT rather than reading an env module, because
 * there are now two deployables with two independent env parses (phase 30a §1.1 E): the
 * storefront's `@repo/env` requires storefront-only secrets, and `apps/console` must not need
 * them to boot. `./client.ts` is this factory bound to `@repo/env`; the console binds it to its
 * own `src/env.ts`. Neither app constructs a Pool of its own.
 *
 * `neon-http` is banned here: it cannot run transactions, and every mutation needs one.
 */

// The Neon serverless driver talks WebSocket, and the Node versions we pin have no global
// WebSocket. In bare Node (migrations, Vitest, scripts) it would throw an opaque
// "WebSocket is not defined". Set once, before any Pool is constructed.
if (typeof globalThis.WebSocket === 'undefined') {
  neonConfig.webSocketConstructor = ws;
}

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1)$/;

export type DbClientConfig = {
  /** Pooled — request-path queries through Neon's PgBouncer endpoint. */
  readonly databaseUrl: string;
  /**
   * Unpooled — migrations and every transaction that takes row locks. PgBouncer's transaction
   * mode and `SELECT … FOR UPDATE` session state do not mix (canon §8, Env vars).
   */
  readonly databaseUrlUnpooled: string;
};

export type DbClient = {
  readonly db: ReturnType<typeof drizzle<typeof schema>>;
  readonly dbUnpooled: ReturnType<typeof drizzle<typeof schema>>;
  /** For `db/migrate.ts` and integration tests, which must close the socket to let Node exit. */
  readonly pools: { readonly pool: Pool; readonly poolUnpooled: Pool };
};

export function createDbClient(config: DbClientConfig): DbClient {
  // Local development and CI run a plain Postgres container, not Neon, and the driver's
  // WebSocket has to terminate somewhere — the `wsproxy` container from docker-compose.dev.yml
  // is that somewhere (Neon's own local-dev recipe). When wsProxy is a FUNCTION the driver uses
  // its return value verbatim (no ?address= is appended), so the target is pinned here:
  // `postgres:55432` is the compose/CI service name and port, resolved on the Docker network by
  // the wsproxy container itself. psql on the host reaches the same database at
  // localhost:55432 (the published port). Real Neon hosts (*.neon.tech) never enter this branch.
  if (LOCAL_HOSTS.test(new URL(config.databaseUrl).hostname)) {
    // 127.0.0.1, never `localhost`: on this platform localhost resolves to ::1 first and
    // Docker's IPv6 port forwarding blackholes, while IPv4 forwards fine.
    neonConfig.wsProxy = () => '127.0.0.1:55433/v1?address=postgres:55432';
    neonConfig.useSecureWebSocket = false;
    neonConfig.pipelineTLS = false;
    neonConfig.pipelineConnect = false;
  }

  const pool = new Pool({ connectionString: config.databaseUrl });
  const poolUnpooled = new Pool({ connectionString: config.databaseUrlUnpooled });

  return {
    db: drizzle(pool, { schema }),
    dbUnpooled: drizzle(poolUnpooled, { schema }),
    pools: { pool, poolUnpooled },
  };
}
