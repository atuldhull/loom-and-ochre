'use client';

import { Button, Container, Link } from '@repo/ui';

/**
 * 500 — PAGE-061, §5.1.58. An error boundary, so it is a client component by definition.
 *
 * **SEC-040: no stack trace, no exception message, no vendor name, no file path, no environment
 * variable reaches the browser. Ever.** `error.message` is not rendered here and must never be —
 * it is the message a developer wrote for a developer, and it routinely names a table, a driver or
 * a URL. Only `error.digest` is shown: a short, non-sensitive reference that Next generates and
 * that we can look up. When Sentry lands (phase 49) the Sentry event id replaces it.
 *
 * §5.1.58's third sentence — "Your cart is safe." — is deliberately **dropped this phase**. There
 * is no cart until phase 17, and we do not make promises we cannot keep. It goes back in with the
 * cart, and not before.
 */
export default function StorefrontError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Container width="prose" className="py-16">
      <h1 className="font-display text-display-l">Something broke at our end.</h1>
      <p className="mt-4 text-body-l text-ink-secondary">
        Not your fault, and nothing you did is lost.
      </p>

      {error.digest !== undefined ? (
        <p className="mt-6 text-body-m text-ink-secondary">
          If you tell me this code — <code className="font-text">{error.digest}</code> — I can see
          exactly what happened.
        </p>
      ) : null}

      <div className="mt-12 flex flex-col gap-4">
        <div>
          <Button type="button" variant="primary" size="md" onClick={reset}>
            Try again
          </Button>
        </div>

        <ul className="flex flex-col gap-3">
          <li>
            <Link href="/shop" variant="inline">
              Go to the shop
            </Link>
          </li>
          <li>
            <Link href="/pages/contact" variant="inline">
              Write to the studio
            </Link>
          </li>
        </ul>
      </div>
    </Container>
  );
}
