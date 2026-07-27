import { settingsRepository } from '@repo/db/repositories/settings';
import { CATEGORY_TREE, categoryHref, Container, Link } from '@repo/ui';
import type { Metadata } from 'next';

/**
 * The body of the **410 Gone** (phase 15d §2.3 item 5, RD-6).
 *
 * WHY A ROUTE AND NOT A STRING IN THE PROXY. SEO-24 forbids an empty 410: a status code with no
 * body is a dead end for the person who followed the link, and Google treats a bodiless error
 * as a soft signal it cannot classify. A real page means the studio's shell, the design tokens,
 * real navigation and real copy — none of which can be hand-rolled into a proxy response
 * without hard-coding a hex, which fails review (_context §5).
 *
 * WHY IT NEVER ANSWERS 200. `proxy.ts` rewrites a soft-deleted PDP here **with status 410**, and
 * intercepts a direct `GET /gone` to serve the same 410. A page that says "this is gone" while
 * answering 200 is the soft-404 SEO-24 exists to prevent, so this route has no 200 arm at all.
 *
 * WHY THE COPY IS SPECIFIC WHERE `not-found.tsx` IS VAGUE. The 404's vagueness is a security
 * requirement (SEC-030): it is the uniform answer to `/wp-admin`, to a DRAFT slug and to another
 * customer's order number, and explaining itself would leak. A 410 is the opposite case — the
 * studio is deliberately asserting "this existed, I withdrew it, stop asking" — so it may, and
 * should, say so in Aarti's own voice. Nothing here names the piece, the reason or the date: the
 * assertion is about the address, not about the object.
 *
 * A SOLD piece NEVER reaches this page (RD-5): it stays 200, indexed and self-canonical.
 */
export async function generateMetadata(): Promise<Metadata> {
  // 34g / NN-07: the shop name is a `Setting`, read live here (never the deleted env var).
  return {
    title: `That piece is no longer listed — ${await settingsRepository.brandName()}`,
    // 15a's rule, unchanged: `noindex` is a property of the ROUTE, never of the environment
    // (SEO-50). `follow` stays on so the links below still pass a crawler onward.
    robots: { index: false, follow: true },
  };
}

export default function GonePage() {
  return (
    <Container width="prose" className="py-16">
      <h1 className="font-display text-display-l">That piece is no longer listed.</h1>
      <p className="mt-4 text-body-l text-ink-secondary">
        I took this page down, and I haven&rsquo;t put anything in its place. If you had it
        bookmarked, that&rsquo;s why it stopped working &mdash; not a mistake at your end.
      </p>
      <p className="mt-4 text-body-m text-ink-secondary">
        A piece I have sold stays up, with its photographs and its story, so you can still find it.
        This address is different: there is nothing behind it any more.
      </p>

      <nav className="mt-12" aria-label="Where to go next">
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          <li>
            <Link href="/shop" variant="inline">
              See what is in the shop today
            </Link>
          </li>
          {CATEGORY_TREE.map((l1) => (
            <li key={l1.slug}>
              <Link href={categoryHref(l1)} variant="inline">
                {l1.label}
              </Link>
            </li>
          ))}
          <li>
            <Link href="/pages/contact" variant="inline">
              Ask me what happened to it
            </Link>
          </li>
        </ul>
      </nav>
    </Container>
  );
}
