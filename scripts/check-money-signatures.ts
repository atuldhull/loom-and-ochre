import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

/**
 * NFR-ARCH-003, second half: no exported signature in core/money/** may accept or return a
 * bare `number`. Two sanctioned exceptions, honoured STRUCTURALLY rather than by name:
 *   1. `CURRENCY_EXPONENT`'s value type (`Record<Currency, number>`) — a constant, not a
 *      signature. Constants are never function-like, so they are simply not scanned.
 *   2. Numeric literal union types (`compare`'s `-1 | 0 | 1`) — a literal type contains no
 *      `number` KEYWORD node, so the AST check passes it without a special case.
 *
 * Uses the TypeScript compiler API on declared parameter/return types — a text grep for the
 * word "number" would flag both exceptions and is not acceptable (§2.5). An exported function
 * with no declared return type is also a violation: inference cannot be audited.
 *
 * Scans `<root>/packages/core/src/money/**` and `<root>/core/money/**` (the fixture trees use
 * the logical layout). Exit 1 with `file:line — <symbol>: <what is wrong>`; exit 0 when clean.
 */

const root = path.resolve(process.argv[2] ?? '.');
const violations: string[] = [];

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

const files = [
  ...walk(path.join(root, 'packages', 'core', 'src', 'money')),
  ...walk(path.join(root, 'core', 'money')),
];

function containsNumberKeyword(node: ts.Node): boolean {
  if (node.kind === ts.SyntaxKind.NumberKeyword) return true;
  return ts.forEachChild(node, containsNumberKeyword) ?? false;
}

function isExported(node: ts.HasModifiers): boolean {
  return (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

for (const file of files) {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, 'utf8'),
    ts.ScriptTarget.ES2022,
    true,
  );
  const rel = path.relative(root, file).replaceAll('\\', '/');

  const report = (node: ts.Node, symbol: string, what: string) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    violations.push(`${rel}:${line + 1} — ${symbol}: ${what}`);
  };

  const checkSignature = (
    fn: ts.SignatureDeclaration,
    symbol: string,
    requireReturnAnnotation: boolean,
  ) => {
    for (const param of fn.parameters) {
      if (param.type && containsNumberKeyword(param.type)) {
        report(
          param,
          symbol,
          `parameter '${param.name.getText(source)}' accepts a bare number; money is Money (bigint minor units + currency) (DM-01).`,
        );
      }
    }
    if (fn.type) {
      if (containsNumberKeyword(fn.type)) {
        report(
          fn.type,
          symbol,
          'returns a bare number; a numeric literal union or Money is required (DM-01).',
        );
      }
    } else if (requireReturnAnnotation) {
      report(
        fn,
        symbol,
        'exported money function must declare its return type — inference cannot be audited.',
      );
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && isExported(node)) {
      checkSignature(node, node.name?.text ?? '(anonymous)', true);
    }

    if (ts.isVariableStatement(node) && isExported(node)) {
      for (const decl of node.declarationList.declarations) {
        const name = decl.name.getText(source);
        if (
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          checkSignature(decl.initializer, name, true);
        }
      }
    }

    if (ts.isClassDeclaration(node) && isExported(node)) {
      const className = node.name?.text ?? '(anonymous class)';
      for (const member of node.members) {
        if (ts.isConstructorDeclaration(member)) {
          checkSignature(member, `${className}.constructor`, false);
        } else if (ts.isMethodDeclaration(member)) {
          checkSignature(member, `${className}.${member.name.getText(source)}`, true);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
}

if (violations.length > 0) {
  for (const v of violations) console.error(v);
  process.exit(1);
}
