import { notFound } from 'next/navigation';

import { env } from '../../../../env';

/**
 * The only way to reach the 500 boundary on purpose.
 *
 * You cannot navigate to an error boundary, so the axe scan and the Playwright spec need a route
 * that throws. This is it, and it exists **in development and test only** — in production it is a
 * 404, gated by exactly the same guard as `/dev/tokens`.
 *
 * The thrown message is deliberately boring: SEC-040 says the message never reaches the browser,
 * and the fastest way to be sure of that is for there to be nothing in it worth leaking.
 */
export default function BoomPage() {
  if (env.NODE_ENV === 'production') notFound();

  throw new Error('Deliberate failure — /dev/boom exists to exercise the error boundary.');
}
