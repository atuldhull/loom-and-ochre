import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

import rule from '../../eslint-rules/no-arbitrary-values.js';

/**
 * The guard's guard. A lint rule that nobody proves is a comment.
 *
 * ESLint's RuleTester picks up `describe`/`it` from the global scope when they are there and runs
 * synchronously when they are not. Phase 1 bans Vitest globals, so it runs synchronously — which is
 * why each `run()` is wrapped in an `it()` of our own. A failure throws, and the test goes red.
 */
const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      ecmaFeatures: { jsx: true },
    },
  },
});

describe('no-arbitrary-values', () => {
  it('given valid and invalid fixtures, when the rule runs, then it fires on exactly the invalid ones', () => {
    ruleTester.run('no-arbitrary-values', rule, {
      valid: [
        // Tokens, through Tailwind utilities that map 1:1 onto them. The whole point.
        { code: 'const a = <div className="w-6 text-ink-primary" />;' },
        { code: 'const a = <div className="p-4 bg-surface-raised rounded-sm shadow-1" />;' },
        // A `var()` reference IS the token. Forcing it through a class would be ceremony.
        { code: "const a = <div style={{ padding: 'var(--space-4)' }} />;" },
        { code: "const a = <div style={{ backgroundColor: 'var(--color-accent)' }} />;" },
        { code: "const a = <div style={{ transitionDuration: 'var(--motion-base)' }} />;" },
        // Unitless and non-length values are not what this rule is for.
        { code: 'const a = <div style={{ opacity: 0.5, zIndex: 10 }} />;' },
        { code: "const a = <div style={{ display: 'flex' }} />;" },
        { code: "const a = <div className={cn('w-6', isOpen && 'bg-accent-wash')} />;" },
        { code: "const classes = cn('text-body-m', 'text-ink-secondary');" },
        // A bracketed character in ordinary text is not a Tailwind class.
        { code: 'const a = <p>An array is written [like this].</p>;' },
      ],

      invalid: [
        {
          code: 'const a = <div className="w-[13px]" />;',
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: 'const a = <div className="text-[#ff0000]" />;',
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: 'const a = <div className="w-[calc(100%-2px)]" />;',
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: "const a = <div className={cn('p-4', open && 'h-[42px]')} />;",
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: 'const classes = clsx("gap-[7px]");',
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: 'const a = <div className={`w-[13px] ${extra}`} />;',
          errors: [{ messageId: 'arbitraryClass' }],
        },
        {
          code: "const a = <div style={{ color: '#ff0000' }} />;",
          errors: [{ messageId: 'rawStyleValue' }],
        },
        {
          code: "const a = <div style={{ padding: '13px' }} />;",
          errors: [{ messageId: 'rawStyleValue' }],
        },
        {
          code: "const a = <div style={{ transitionDuration: '250ms' }} />;",
          errors: [{ messageId: 'rawStyleValue' }],
        },
      ],
    });
  });
});
