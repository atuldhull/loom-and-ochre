import { closePools } from './_admin-fixture';

/**
 * The one place the E2E database sockets are closed (see `closePools`).
 *
 * It runs after every spec file in the run, so it can never take the connection out from under a
 * file that has not been loaded yet — which is exactly what a per-file `test.afterAll` did.
 */
export default async function globalTeardown(): Promise<void> {
  await closePools();
}
