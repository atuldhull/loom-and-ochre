import fs from 'node:fs';
import path from 'node:path';

/**
 * GATE-06 / NFR-ARCH-003: any column whose name ends in `Minor` must be `bigint` —
 * `bigint('xMinor', { mode: 'bigint' })` in Drizzle, `bigint` in SQL. A numeric, decimal,
 * real, double precision, float or integer money column fails the build by name (DM-01).
 *
 * Scans `<root>/db/schema/**` (*.ts) and `<root>/db/migrations/**` (*.sql). The root defaults
 * to the repo root; the tests point it at tests/fixtures/money-checks/* to prove the teeth.
 * Exit 1 with `file:line — <column>: <what is wrong>` per violation; exit 0 silent when clean.
 */

const root = path.resolve(process.argv[2] ?? '.');
const violations: string[] = [];

function walk(dir: string, extension: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, extension));
    else if (entry.name.endsWith(extension)) out.push(full);
  }
  return out;
}

const relative = (file: string) => path.relative(root, file).replaceAll('\\', '/');

// --- Drizzle schema files -------------------------------------------------------------------
for (const file of walk(path.join(root, 'db', 'schema'), '.ts')) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const at = `${relative(file)}:${i + 1}`;

    // Form 1: the SQL column name is the builder's first string argument: builder('xMinor', …)
    for (const m of line.matchAll(/\b(\w+)\(\s*'(\w*Minor)'/g)) {
      const [, builder, column] = m;
      if (builder !== 'bigint') {
        violations.push(
          `${at} — ${column}: money column uses ${builder}(), must be bigint('${column}', { mode: 'bigint' }) (DM-01).`,
        );
      } else if (!line.includes("mode: 'bigint'")) {
        violations.push(
          `${at} — ${column}: bigint() without { mode: 'bigint' } surfaces as a JS number and loses precision above 2^53 (DM-01).`,
        );
      }
    }

    // Form 2: the property key ends in Minor but the builder names a different SQL column.
    for (const m of line.matchAll(/\b(\w*Minor)\s*:\s*(\w+)\(/g)) {
      const [, column, builder] = m;
      if (builder !== 'bigint') {
        violations.push(
          `${at} — ${column}: money property uses ${builder}(), must be bigint (DM-01).`,
        );
      }
    }
  });
}

// --- SQL migrations --------------------------------------------------------------------------
const BANNED_SQL_TYPES =
  /^(numeric|decimal|real|double\s+precision|float[48]?|float|integer|int[248]?|smallint)\b/i;

for (const file of walk(path.join(root, 'db', 'migrations'), '.sql')) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (line.trimStart().startsWith('--')) return; // a comment is not a column definition
    // Only a column DEFINITION declares a type: the quoted name opens the trimmed line
    // (a CREATE TABLE body) or follows ADD COLUMN. A CHECK expression mentioning a money
    // column ("compareAtPriceMinor" IS NULL OR …, phase 4b) is not a definition — the type
    // it guards was already vetted where it was defined.
    const m =
      /^(?:ALTER TABLE\s+"\w+"\s+ADD COLUMN\s+(?:IF NOT EXISTS\s+)?)?"(\w*Minor)"\s+([a-zA-Z0-9_ ()]+)/.exec(
        line.trimStart(),
      );
    if (!m) return;
    const [, column, typeText] = m;
    const type = (typeText ?? '').trim();
    if (BANNED_SQL_TYPES.test(type)) {
      violations.push(
        `${relative(file)}:${i + 1} — ${column}: money column is ${type.split(/[\s(]/)[0]}, must be bigint (DM-01).`,
      );
    } else if (!/^bigint\b/i.test(type)) {
      violations.push(
        `${relative(file)}:${i + 1} — ${column}: money column must be bigint, found "${type}" (DM-01).`,
      );
    }
  });
}

if (violations.length > 0) {
  for (const v of violations) console.error(v);
  process.exit(1);
}
