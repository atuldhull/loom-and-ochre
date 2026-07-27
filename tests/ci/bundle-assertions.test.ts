import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

/**
 * Phase 30c §2.3 / AC 3–6: the three bundle assertions have teeth.
 *
 * Each script is spawned exactly as `pnpm check` and CI run it — once against the real tree
 * (exit 0, silent) and once against a tree carrying a deliberately planted violation (exit 1,
 * offender named). A gate nobody has ever seen fail is a gate nobody can trust.
 *
 * THE PLANTS ARE MADE AND REMOVED BY THIS TEST. Each one appends to an existing file and the
 * original bytes are written back in a `finally`, so nothing survives the run and nothing can
 * reach a commit. `afterEach` restores again, belt and braces, if an assertion throws.
 */
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

/** A real public route file — a page, so the planted import is a public-route import. */
const STOREFRONT_PAGE = path.join(
  REPO_ROOT,
  'apps',
  'storefront',
  'src',
  'app',
  '(storefront)',
  'dev',
  'tokens',
  'page.tsx',
);

/** A real console route file, for the converse assertion. */
const CONSOLE_PAGE = path.join(REPO_ROOT, 'apps', 'console', 'src', 'app', 'signin', 'page.tsx');

function runScript(script: string) {
  return spawnSync(process.execPath, [TSX_CLI, path.join(REPO_ROOT, 'scripts', script)], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
}

const restorers: (() => void)[] = [];

/** Prepend `plant` to `file`, run `body`, and put the original bytes back whatever happens. */
function withPlant<T>(file: string, plant: string, body: () => T): T {
  const original = fs.readFileSync(file, 'utf8');
  const restore = () => fs.writeFileSync(file, original);
  restorers.push(restore);
  try {
    fs.writeFileSync(file, `${plant}\n${original}`);
    return body();
  } finally {
    restore();
  }
}

afterEach(() => {
  while (restorers.length > 0) restorers.pop()?.();
});

describe('check-public-bundle-module-graph.ts (SEC-201 part 1, canon §6 rule 7)', () => {
  it('given the real tree, when walked from every route entry, then it exits 0 with no output', () => {
    const result = runScript('check-public-bundle-module-graph.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('given a public route importing @repo/core/admin-auth, when walked, then it exits 1 naming the file and the import chain', () => {
    const result = withPlant(
      STOREFRONT_PAGE,
      "import { evaluateAdminGate } from '@repo/core/admin-auth';\nvoid evaluateAdminGate;",
      () => runScript('check-public-bundle-module-graph.ts'),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('apps/storefront/src/app/(storefront)/dev/tokens/page.tsx');
    expect(result.stderr).toContain('packages/core/src/admin-auth/');
    // The chain, not just the endpoint: entry → boundary, printed file by file.
    expect(result.stderr).toContain('→ packages/core/src/admin-auth/index.ts');
  });

  it('given a public route importing @repo/core/authz, when walked, then it exits 1 — phase 31a joined the boundary (SEC-201)', () => {
    // The authorisation kernel carries admin ACTION NAMES. It is out of the public bundle for
    // exactly the reason the allowlist is, and it is absent from the `@repo/core` barrel for
    // exactly the same reason.
    const result = withPlant(
      STOREFRONT_PAGE,
      "import { evaluateAdminAction } from '@repo/core/authz';\nvoid evaluateAdminAction;",
      () => runScript('check-public-bundle-module-graph.ts'),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('packages/core/src/authz/');
    expect(result.stderr).toContain('→ packages/core/src/authz/index.ts');
  });

  it('given a src/instrumentation-client.ts importing @repo/core/admin-auth, when walked, then it exits 1 — the one browser entry with no manifest key', () => {
    // Next's client instrumentation hook is an entry of its own AND it ships to the browser,
    // but it has no key in `app-path-routes-manifest.json`, so the manifest cross-check cannot
    // see it. If it is not in the walked entry set, an admin import hidden behind it reaches the
    // public origin with both source gates green.
    const file = path.join(REPO_ROOT, 'apps', 'storefront', 'src', 'instrumentation-client.ts');
    expect(fs.existsSync(file), 'the storefront has no client instrumentation hook today').toBe(
      false,
    );
    try {
      fs.writeFileSync(
        file,
        "import { parseAllowlist } from '@repo/core/admin-auth';\n\nvoid parseAllowlist;\n",
      );
      const result = runScript('check-public-bundle-module-graph.ts');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('apps/storefront/src/instrumentation-client.ts');
      expect(result.stderr).toContain('packages/core/src/admin-auth/');
    } finally {
      fs.rmSync(file, { force: true });
    }
    expect(fs.existsSync(file)).toBe(false);
  });

  it('given the plant is removed, when walked again, then it exits 0 — the failure was the plant, not the gate', () => {
    withPlant(STOREFRONT_PAGE, "import '@repo/core/admin-auth';", () => undefined);
    const result = runScript('check-public-bundle-module-graph.ts');
    expect(result.status).toBe(0);
  });
});

describe('check-public-bundle-tokens.ts (SEC-201 part 3, SEC-212)', () => {
  it('given the real tree, when scanned, then it exits 0 with no output', () => {
    const result = runScript('check-public-bundle-tokens.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('given an admin token pasted into a storefront module, when scanned, then it exits 1 naming the file, the line and the token', () => {
    const result = withPlant(
      STOREFRONT_PAGE,
      "const plantedCookieName = '__Host-admin_session';\nvoid plantedCookieName;",
      () => runScript('check-public-bundle-tokens.ts'),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('__Host-admin_session');
    expect(result.stderr).toMatch(/dev\/tokens\/page\.tsx:\d+/);
  });

  it('given the plant is removed, when scanned again, then it exits 0', () => {
    withPlant(STOREFRONT_PAGE, "const planted = 'OWNER_CONSOLE';", () => undefined);
    const result = runScript('check-public-bundle-tokens.ts');
    expect(result.status).toBe(0);
  });

  it('given the scan, then it does NOT look for `passkey` — customers get passkeys (canon §7.8) and a day-one-red gate gets deleted', () => {
    const source = fs.readFileSync(
      path.join(REPO_ROOT, 'scripts', 'check-public-bundle-tokens.ts'),
      'utf8',
    );
    const tokenList = /const TOKENS = \[([\s\S]*?)\] as const;/.exec(source)?.[1] ?? '';
    expect(tokenList).not.toContain('passkey');
    expect(tokenList).toContain('__Host-admin_session');
    expect(tokenList).toContain('ADMIN_GOOGLE_SUBJECT_ALLOWLIST');
  });
});

describe('check-admin-bundle.ts (SEC-207 — the converse)', () => {
  it('given the real console tree, when scanned, then it exits 0 with no output', () => {
    const result = runScript('check-admin-bundle.ts');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('given a razorpay import in a console module, when scanned, then it exits 1 naming the file', () => {
    const result = withPlant(CONSOLE_PAGE, "import Razorpay from 'razorpay';\nvoid Razorpay;", () =>
      runScript('check-admin-bundle.ts'),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('apps/console/src/app/signin/page.tsx');
    expect(result.stderr).toContain('razorpay');
  });

  it('given a @stripe/* import in a console module, when scanned, then it exits 1 — the other gateway is not a loophole', () => {
    const result = withPlant(CONSOLE_PAGE, "import '@stripe/stripe-js';", () =>
      runScript('check-admin-bundle.ts'),
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('@stripe/stripe-js');
  });

  it('given the plant is removed, when scanned again, then it exits 0', () => {
    withPlant(CONSOLE_PAGE, "import 'razorpay';", () => undefined);
    const result = runScript('check-admin-bundle.ts');
    expect(result.status).toBe(0);
  });

  it("given the console's route manifest, then it declares no /checkout and no /cart route (AC 5)", () => {
    const manifestPath = path.join(
      REPO_ROOT,
      'apps',
      'console',
      '.next',
      'app-path-routes-manifest.json',
    );
    // The manifest only exists after a console build. When it does, it is the authority;
    // when it does not, the script walks apps/console/src/app, which is what is asserted here.
    const routes = fs.existsSync(manifestPath)
      ? Object.values(JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, string>)
      : fs
          .readdirSync(path.join(REPO_ROOT, 'apps', 'console', 'src', 'app'), {
            withFileTypes: true,
          })
          .filter((entry) => entry.isDirectory())
          .map((entry) => `/${entry.name}`);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect(route.startsWith('/checkout')).toBe(false);
      expect(route.startsWith('/cart')).toBe(false);
    }
  });
});

describe('the three assertions are wired into pnpm check and CI (AC 6)', () => {
  const SCRIPTS = [
    'check-public-bundle-module-graph.ts',
    'check-public-bundle-tokens.ts',
    'check-admin-bundle.ts',
  ];

  it('given package.json, then `pnpm check` runs all three', () => {
    const packageJson = fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
    const scripts = (JSON.parse(packageJson) as { scripts: Record<string, string> }).scripts;
    // `check` delegates to the two named sub-scripts; follow them rather than asserting on a
    // single long string, so the wiring stays readable in package.json.
    const check = scripts.check ?? '';
    expect(check).toContain('check:public-bundle');
    expect(check).toContain('check:admin-bundle');
    const reachable = [check, scripts['check:public-bundle'], scripts['check:admin-bundle']].join(
      ' ',
    );
    for (const script of SCRIPTS) expect(reachable).toContain(script);
  });

  it('given the CI workflow, then all three run on every PR', () => {
    const workflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf8',
    );
    // The workflow runs the same two pnpm scripts `pnpm check` runs — asserted above to reach
    // all three files — rather than re-spelling three paths that could drift apart.
    expect(workflow).toContain('pnpm check:public-bundle');
    expect(workflow).toContain('pnpm check:admin-bundle');
  });

  it('given the CI unit job, then the admin-console vitest project gates a PR', () => {
    const workflow = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf8',
    );
    expect(workflow).toContain('--project admin-console');
  });
});
