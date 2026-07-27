import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import prettier from 'eslint-config-prettier';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import noArbitraryValues from './eslint-rules/no-arbitrary-values.js';

/**
 * One flat config at the root, covering every workspace.
 *
 * The two rules that matter are the boundary rules:
 *   1. core/ is framework-free (canon §3, §8).
 *   2. process.env is read in exactly one file (canon §8, Env vars).
 * `tests/lint-boundary.test.ts` is the guard's guard: it lints source text through the
 * ESLint Node API and asserts both rules actually fire.
 */

const CORE_BOUNDARY_MESSAGE =
  'core/ is framework-free: no React, no Next, no ORM, no vendor SDK (canon §3, §8).';

const ENV_BOUNDARY_MESSAGE = 'Read env through src/env.ts only (canon §8, Env vars).';

/** The only files permitted to read the raw environment. Nothing joins this list without a fight. */
const ENV_READERS = [
  // Phase 3 moved the single Zod parse from apps/storefront/src/env.ts to @repo/env (§1.2.2);
  // the storefront file is now a re-export and reads nothing.
  'packages/env/src/index.ts',
  // Phase 30a §1.1 E: the console is a SECOND DEPLOYABLE with a SECOND, INDEPENDENT env parse.
  // One parse per deployable, not one per monorepo — `apps/console/src/env.ts` deliberately does
  // not import `@repo/env`, because the storefront imports that module and an admin variable
  // name in the public module graph is exactly what SEC-212 forbids.
  'apps/console/src/env.ts',
  // Phase 30e: `apps/console/src/env.ts` parses ONCE, at import. A spec that must exercise the
  // OIDC door with a configured Google client and a known allowlist has to set those values
  // before that module loads, and this side-effecting helper — imported first by every 30e spec
  // — is the ONE place under `tests/` that does it. No other test file reads `process.env`.
  'tests/console/helpers/configure-google-env.ts',
  // Phase 30e AC 9 / `SEC-238`: the one spec that proves the door denies with BOTH storage tiers
  // unreachable has to point the console at an unresolvable host before its env parses.
  'tests/console/helpers/configure-storage-unreachable.ts',
  'apps/storefront/next.config.ts',
  'apps/storefront/playwright.config.ts',
  'apps/console/playwright.config.ts',
  'vitest.config.ts',
  'eslint.config.mjs',
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/.next/**',
      '**/coverage/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/dist/**',
      '**/next-env.d.ts',
      // Deliberately-illegal source the money CI guards are tested against. Not code.
      'tests/fixtures/**',
      // drizzle-kit's generated snapshots.
      'db/migrations/meta/**',
      // Lighthouse CI's config (phase 13c) — a third-party tool's CommonJS config, not app code.
      'lighthouserc.cjs',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
  },

  // Config files that are not in any TS project, and JS that needs no type information.
  {
    files: ['**/*.mjs', '**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Repo-wide: env is read in one file, or it is not read at all (canon §8).
  {
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: ENV_BOUNDARY_MESSAGE },
      ],
    },
  },
  {
    files: ENV_READERS,
    rules: {
      'no-restricted-properties': 'off',
    },
  },

  // The core/ boundary. This is the point of the phase.
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'react',
                'react-dom',
                'react/*',
                'react-dom/*',
                'next',
                'next/*',
                'drizzle-orm',
                'drizzle-orm/*',
                '@neondatabase/*',
                '@repo/storefront',
                '**/apps/**',
                '**/adapters/**',
              ],
              message: CORE_BOUNDARY_MESSAGE,
            },
          ],
        },
      ],
      // `any` is banned in core/ (canon §7.5, PRD §20.9.1 stage 3).
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },

  // Next's plugin, scoped to the two Next apps and nowhere else.
  {
    files: ['apps/storefront/**/*.{ts,tsx}', 'apps/console/**/*.{ts,tsx}'],
    plugins: { '@next/next': nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      // A Pages Router rule. This app is App Router only, and the rule prints a warning to
      // stdout on every run looking for a pages/ directory that will never exist.
      '@next/next/no-html-link-for-pages': 'off',
    },
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },

  /**
   * The design system's two guards. Both are scoped to the code that renders — `packages/ui`,
   * the storefront and (phase 30a) the console — and to nothing else.
   *
   *   1. `no-arbitrary-values` — tokens are the only values (canon §9, §13.14.1).
   *   2. `jsx-a11y` — and specifically `tabindex-no-positive`, because canon K-3 requires a CI lint
   *      that fails the build on a positive `tabindex`. The plugin already has that rule; a
   *      hand-written one would be a worse copy of it.
   */
  {
    files: [
      'packages/ui/**/*.{ts,tsx}',
      'apps/storefront/**/*.{ts,tsx}',
      'apps/console/**/*.{ts,tsx}',
    ],
    plugins: {
      'jsx-a11y': jsxA11y,
      'design-system': { rules: { 'no-arbitrary-values': noArbitraryValues } },
    },
    rules: {
      ...jsxA11y.flatConfigs.recommended.rules,
      'jsx-a11y/tabindex-no-positive': 'error',
      'design-system/no-arbitrary-values': 'error',
    },
    languageOptions: {
      globals: { ...globals.browser },
    },
  },

  // The React test environment. jsdom, so browser globals; and the tests deliberately render
  // hostile markup (a positive tabindex, a bad className) to prove the guards fire.
  {
    files: ['tests/ui/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },

  prettier,
);
