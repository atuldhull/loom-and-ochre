import fs from 'node:fs';
import path from 'node:path';

/**
 * AL-01 GUARD (phase 33d) — there is no `SMS` and no `PUSH` alert channel, ever (`RISK-01`: neither
 * had a vendor in the locked stack; canon v2.1 removed PRD §20.4.7's dead `EMAIL|SMS|PUSH`).
 *
 *     pnpm tsx scripts/check-no-sms-push.ts
 *
 * **What it looks for, and why it is the QUOTED literal, not the bare word.** The risk is SMS/PUSH
 * reappearing as a CHANNEL VALUE — which in this codebase would be a quoted string literal `'SMS'`
 * or `"PUSH"` in an enum array, a channel map or a comparison. The bare words `SMS`/`PUSH` already
 * appear — correctly — in the COMMENTS of eight files (enums.ts, ops.ts, the migrations, derive-mode,
 * two db tests) that document their deliberate ABSENCE, and in Markdown code-spans (backticks). A
 * strict "the string appears nowhere" grep would fail the tree that documents the rule, which is why
 * it targets single/double-quoted literals only. Backtick code-spans in prose are not matched.
 *
 * The 33d prompt's AC-1 phrasing ("the strings appear in no source file") is read this way — the
 * canon intent is no SMS/PUSH CHANNEL, and the tree deliberately explains their absence in words.
 * This is a deliberate wording interpretation.
 *
 * Exit 0 silent when clean; exit 1 naming the file:line when a quoted `SMS`/`PUSH` reappears.
 */

const ROOTS = ['apps', 'packages', 'adapters', 'db', 'scripts', 'tests'];
const EXTENSIONS = new Set(['.ts', '.tsx', '.sql']);
// Self-exclusion: this guard and any dedicated spec necessarily name the very strings they forbid.
const EXEMPT_BASENAMES = new Set(['check-no-sms-push.ts', 'no-sms-no-push.test.ts']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'coverage']);

/** A single- or double-quoted `SMS`/`PUSH` literal — a channel VALUE, never a comment code-span. */
const QUOTED_CHANNEL = /['"](SMS|PUSH)['"]/;

const failures: string[] = [];

function walk(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      continue;
    }
    if (!EXTENSIONS.has(path.extname(entry.name))) continue;
    if (EXEMPT_BASENAMES.has(entry.name)) continue;

    const full = path.join(dir, entry.name);
    const lines = fs.readFileSync(full, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (QUOTED_CHANNEL.test(line)) {
        failures.push(`${full}:${index + 1}: ${line.trim()}`);
      }
    });
  }
}

for (const root of ROOTS) {
  if (fs.existsSync(root)) walk(root);
}

if (failures.length > 0) {
  process.stderr.write('check-no-sms-push FAILED — SMS/PUSH is not an alert channel (AL-01):\n');
  for (const failure of failures) process.stderr.write(`  - ${failure}\n`);
  process.exit(1);
}

process.stdout.write('AL-01 holds: no quoted SMS/PUSH channel literal in source.\n');
