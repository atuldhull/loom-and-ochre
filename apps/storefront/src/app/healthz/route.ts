import { healthReport } from '@repo/core';

import { env } from '../../env';

// A liveness probe answers for the process, never for its dependencies. It touches no database,
// makes no network call and authorises nothing — so it must never be cached.
export const dynamic = 'force-dynamic';

export function GET(): Response {
  // core/ is pure: it reads neither the clock nor the environment, so the route supplies both.
  const report = healthReport({
    service: 'storefront',
    buildSha: env.BUILD_SHA,
    checkedAt: new Date(),
  });

  return new Response(JSON.stringify(report), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
