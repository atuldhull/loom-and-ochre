import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The guard's guard.
 *
 * The core/ boundary and the env boundary are lint rules, and a lint rule that nobody proves is a
 * comment. These tests hand ESLint deliberately-illegal source text and assert the rules fire.
 *
 * The filePath we pass is a REAL file on disk. ESLint lints the text we give it, but it resolves
 * both the config and the TypeScript project from the path — an invented path is in no tsconfig,
 * and type-aware linting would throw "file not found in project" instead of returning messages.
 */

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CORE_FILE = fileURLToPath(new URL('../packages/core/src/health.ts', import.meta.url));

const CORE_BOUNDARY_MESSAGE =
  'core/ is framework-free: no React, no Next, no ORM, no vendor SDK (canon §3, §8).';

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({ cwd: REPO_ROOT });
});

async function messagesFor(source: string, ruleId: string) {
  const results = await eslint.lintText(source, { filePath: CORE_FILE });
  const [result] = results;
  if (result === undefined) {
    throw new Error('ESLint returned no result for the linted text.');
  }
  return result.messages.filter((message) => message.ruleId === ruleId);
}

describe('the core/ framework-free boundary', () => {
  it('given a React import in core/, when it is linted, then no-restricted-imports fires with the canon message', async () => {
    const messages = await messagesFor(
      `import React from 'react';\nexport const two = 1 + 1;\n`,
      'no-restricted-imports',
    );

    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages[0]?.message).toContain(CORE_BOUNDARY_MESSAGE);
  });

  it('given a drizzle-orm import in core/, when it is linted, then no-restricted-imports fires with the canon message', async () => {
    const messages = await messagesFor(
      `import { drizzle } from 'drizzle-orm';\nexport const two = 1 + 1;\n`,
      'no-restricted-imports',
    );

    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages[0]?.message).toContain(CORE_BOUNDARY_MESSAGE);
  });
});

describe('the env boundary', () => {
  it('given a process.env read outside src/env.ts, when it is linted, then no-restricted-properties fires', async () => {
    const messages = await messagesFor(
      `const x = process.env.DATABASE_URL;\nexport const y = x;\n`,
      'no-restricted-properties',
    );

    expect(messages.length).toBeGreaterThanOrEqual(1);
  });
});

describe('a clean core/ module', () => {
  it('given framework-free source with no env read, when it is linted, then neither boundary rule fires', async () => {
    const source = `export const two = 1 + 1;\n`;

    expect(await messagesFor(source, 'no-restricted-imports')).toHaveLength(0);
    expect(await messagesFor(source, 'no-restricted-properties')).toHaveLength(0);
  });
});
