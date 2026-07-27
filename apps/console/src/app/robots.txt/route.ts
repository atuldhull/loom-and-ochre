import { ADMIN_ROBOTS_TXT } from '../../server/robots';

// SEC-205 / SEO-09. The body is `src/server/robots.ts`; see the reasoning there.
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return new Response(ADMIN_ROBOTS_TXT, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
