import './configure-google-env';

/**
 * `SEC-238` / phase 30e AC 9, staged honestly: **with Redis and Postgres both unreachable, admin
 * sign-in is DENIED** — through the real route, not through a mock.
 *
 * Like its sibling, this is a SIDE-EFFECTING module that must run before `apps/console/src/env.ts`
 * parses, so the spec that uses it lists it as its first import. It is on the ESLint
 * `ENV_READERS` allow-list for that reason and no other, and it is imported by exactly one spec.
 *
 * The host is `.invalid` — RFC 2606 reserves it, so it can never resolve, on any network, in any
 * office. A `127.0.0.1` URL would NOT work here: `db/create-client.ts` recognises a loopback host
 * and routes it through the local `wsproxy` container, whose target is pinned to the real
 * database, so a "dead" loopback port would quietly connect to a live Postgres.
 *
 * Upstash is left on its honest UNCONFIGURED default, which throws without a network call. Both
 * tiers therefore fail, and `apps/console/src/server/rate-limit.ts` has exactly one `return
 * 'ALLOW'` and it is unreachable from a count that was never read.
 */
const UNREACHABLE = 'postgresql://nobody:nothing@storage.invalid:5432/nowhere';

process.env['DATABASE_URL'] = UNREACHABLE;
process.env['DATABASE_URL_UNPOOLED'] = UNREACHABLE;
process.env['UPSTASH_REDIS_REST_URL'] = 'unconfigured';
process.env['UPSTASH_REDIS_REST_TOKEN'] = 'unconfigured';
