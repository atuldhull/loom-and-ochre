import Link from 'next/link';
import type { ReactNode } from 'react';

import { CONSOLE_ROOT_PATH } from '../server/console-landing';

/**
 * ConsoleSystemPage — the one shape PAGE-ADM-30's system pages share (phase 34a §2.6): `/403`,
 * `/500`, `/maintenance` and the console `not-found`.
 *
 * The rules PAGE-ADM-30 sets, in one place so no page can break them: exactly one `<h1>`; plain
 * first-person copy saying WHAT happened and WHAT to do; a link back to Today. **Never a stack
 * trace, never an error code, never a vendor name** — the tests assert the rendered HTML carries
 * no `at ` frame and no `Error:` dump.
 */
export function ConsoleSystemPage({
  title,
  children,
  backHref = CONSOLE_ROOT_PATH,
  backLabel = 'Back to Today',
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly backHref?: string;
  readonly backLabel?: string;
}) {
  return (
    <main className="console-system">
      <h1 className="console-system__title">{title}</h1>
      <div className="console-system__body">{children}</div>
      <Link className="console-system__back" href={backHref}>
        {backLabel}
      </Link>
    </main>
  );
}
