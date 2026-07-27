import { RunbookEntryInvalidError } from './errors';

/**
 * core/runbook/registry — THE Runbook, as pure data and pure functions (phase 34e §2.2).
 *
 * FRAMEWORK-FREE, like the rest of `core/`: no React, no Next, no ORM type, no `any`, no `fs`, no
 * clock, no `process.env`. It **receives** already-read markdown (the console reads the files at
 * build time; `scripts/check-runbook-coverage.ts` reads them under `tsx`) and turns each into a
 * `RunbookEntry`, then answers three questions:
 *
 *   - lookup by `id` (`entryById`),
 *   - the entry that is the default help for a given route (`entryForRoute` — most specific pattern
 *     wins, with a documented fallback when nothing matches),
 *   - the set of server-action names documented across all entries (`coveredActionNames`) — which
 *     is what the CI gate asserts every GUARDED action appears in (`uncoveredGuardedActions`).
 *
 * **Deliberately absent from the core barrel** (`packages/core/src/index.ts`), exactly like
 * `actions`, `access` and `authz`: the barrel is pulled into the public storefront bundle, and the
 * Runbook is Console-only (NN-07 — there are three surfaces and the Runbook is not a fourth).
 * Reachable only at `@repo/core/runbook`.
 */

/**
 * One rendered block of an entry's body. The markdown is parsed to this small, serialisable shape
 * HERE, at build time, so the Console client component renders plain elements and **no markdown
 * parser is ever shipped to the browser** (PERF-ADM-01/02). Two block kinds are all her plain-voice
 * entries need: a paragraph, and an unordered list.
 */
export type RunbookBlock =
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly string[] };

/** One Runbook entry: its id, her title, the routes it is the default help for, the actions it
 *  documents, and its rendered body. Every field is serialisable so the whole set can cross the
 *  server→client boundary as a prop without a runtime fetch. */
export type RunbookEntry = {
  readonly id: string;
  readonly title: string;
  /** Route patterns this entry is the default help for (ADM-020). May be empty (deep-link only). */
  readonly routes: readonly string[];
  /** The `domain.verb` server-action names this entry documents (the CI gate reads these). */
  readonly covers: readonly string[];
  readonly blocks: readonly RunbookBlock[];
};

/** A kebab-case id: lower-case letters, digits and single hyphens. Matches the filename. */
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A `domain.verb` action name, the only shape `covers` may carry (canon §8, Naming). */
const ACTION_NAME_PATTERN = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

/* ============================================================================================== *
 * Parsing — frontmatter + a deliberately tiny markdown subset.                                    *
 * ============================================================================================== */

/**
 * Parse one entry from its filename-derived `id` and raw markdown. **Throws
 * `RunbookEntryInvalidError` on anything malformed** — a missing `---` fence, a missing `title`, an
 * `id` frontmatter that disagrees with the filename, a `covers` value that is not a `domain.verb`
 * name. Build-time failure, never a silent drop (§6).
 */
export function parseRunbookEntry(id: string, raw: string): RunbookEntry {
  if (!ID_PATTERN.test(id)) {
    throw new RunbookEntryInvalidError(id, 'its filename is not a kebab-case id');
  }

  const { frontmatter, body } = splitFrontmatter(id, raw);

  const frontmatterId = readScalar(frontmatter, 'id');
  if (frontmatterId !== undefined && frontmatterId !== id) {
    throw new RunbookEntryInvalidError(
      id,
      `its frontmatter id "${frontmatterId}" does not match its filename`,
    );
  }

  const title = readScalar(frontmatter, 'title');
  if (title === undefined || title.length === 0) {
    throw new RunbookEntryInvalidError(id, 'it has no title');
  }

  const routes = readStringArray(id, frontmatter, 'routes');
  const covers = readStringArray(id, frontmatter, 'covers');
  for (const name of covers) {
    if (!ACTION_NAME_PATTERN.test(name)) {
      throw new RunbookEntryInvalidError(
        id,
        `it documents "${name}", which is not a domain.verb action name`,
      );
    }
  }

  const blocks = parseBody(body);
  if (blocks.length === 0) {
    throw new RunbookEntryInvalidError(id, 'it has no body — an empty help page helps no one');
  }

  return Object.freeze({ id, title, routes, covers, blocks });
}

/** Split the leading `---`-fenced frontmatter from the body. A missing fence is malformed. */
function splitFrontmatter(id: string, raw: string): { frontmatter: string; body: string } {
  const normalised = raw.replace(/\r\n/g, '\n');
  const lines = normalised.split('\n');
  // Skip any leading blank lines, then require the opening fence.
  let start = 0;
  while (start < lines.length && lines[start]?.trim() === '') start += 1;
  if (lines[start]?.trim() !== '---') {
    throw new RunbookEntryInvalidError(id, 'it has no `---` frontmatter block');
  }
  let end = start + 1;
  while (end < lines.length && lines[end]?.trim() !== '---') end += 1;
  if (end >= lines.length) {
    throw new RunbookEntryInvalidError(id, 'its frontmatter block is not closed with `---`');
  }
  return {
    frontmatter: lines.slice(start + 1, end).join('\n'),
    body: lines.slice(end + 1).join('\n'),
  };
}

/** Read a `key: value` scalar from the frontmatter, stripping one layer of matching quotes. */
function readScalar(frontmatter: string, key: string): string | undefined {
  for (const line of frontmatter.split('\n')) {
    const match = /^([A-Za-z]+):(.*)$/.exec(line);
    if (match === null || match[1] !== key) continue;
    return unquote((match[2] ?? '').trim());
  }
  return undefined;
}

/** Read a `key: ['a', 'b']` inline array. Absent ⇒ empty. Malformed brackets ⇒ build failure. */
function readStringArray(id: string, frontmatter: string, key: string): readonly string[] {
  for (const line of frontmatter.split('\n')) {
    const match = /^([A-Za-z]+):(.*)$/.exec(line);
    if (match === null || match[1] !== key) continue;
    const value = (match[2] ?? '').trim();
    if (value === '' || value === '[]') return [];
    if (!value.startsWith('[') || !value.endsWith(']')) {
      throw new RunbookEntryInvalidError(id, `its "${key}" is not an inline [array]`);
    }
    return Object.freeze(
      value
        .slice(1, -1)
        .split(',')
        .map((entry) => unquote(entry.trim()))
        .filter((entry) => entry.length > 0),
    );
  }
  return [];
}

/** Strip one matching pair of single or double quotes, if present. */
function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/**
 * The markdown subset: blank-line-separated paragraphs, and runs of `- ` lines as a list. That is
 * all her entries use, and it is all the client renderer has to know — no headings, no inline
 * emphasis, no links, and above all no `code` fences (NFR-OPS-001 forbids a command in an entry).
 */
function parseBody(body: string): readonly RunbookBlock[] {
  const blocks: RunbookBlock[] = [];
  const paragraph: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
      paragraph.length = 0;
    }
  };
  const flushList = (): void => {
    if (listItems.length > 0) {
      blocks.push({ kind: 'list', items: Object.freeze(listItems) });
      listItems = [];
    }
  };

  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (line === '') {
      flushParagraph();
      flushList();
      continue;
    }
    if (line.startsWith('- ')) {
      flushParagraph();
      listItems.push(line.slice(2).trim());
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();

  return blocks;
}

/* ============================================================================================== *
 * Lookup, route matching, coverage.                                                               *
 * ============================================================================================== */

export function entryById(
  entries: readonly RunbookEntry[],
  id: string,
): RunbookEntry | undefined {
  return entries.find((entry) => entry.id === id);
}

/**
 * The entry that is the default help for `pathname` (ADM-020). **Most specific pattern wins**; when
 * two entries match, the higher score wins, and an exact literal beats a wildcard at the same
 * depth. When nothing matches, the documented default — the entry carrying the catch-all `*`
 * pattern — is returned. `undefined` only if there is no entry and no default at all.
 */
export function entryForRoute(
  entries: readonly RunbookEntry[],
  pathname: string,
): RunbookEntry | undefined {
  let best: RunbookEntry | undefined;
  let bestScore = -1;
  for (const entry of entries) {
    for (const pattern of entry.routes) {
      const score = routeMatchScore(pattern, pathname);
      if (score !== null && score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
  }
  return best;
}

/**
 * How specifically `pattern` matches `pathname`, or `null` if it does not match at all. Higher is
 * more specific. `*` matches anything at score 0 (the documented fallback). `/x/*` matches
 * `/x/<something>` but NOT `/x` itself (the frontmatter lists both `/products` and `/products/*`
 * exactly because they are different). An exact pattern scores one point above a wildcard of the
 * same depth, so `/orders` beats `/orders/*` on `/orders`.
 */
export function routeMatchScore(pattern: string, pathname: string): number | null {
  if (pattern === '*') return 0;

  if (pattern.endsWith('/*')) {
    const prefix = pattern.slice(0, -2);
    if (pathname === prefix) return null; // `/x/*` does not match `/x`
    if (pathname.startsWith(`${prefix}/`)) return depth(prefix) * 10 + 1;
    return null;
  }

  if (pathname === pattern) return depth(pattern) * 10 + 5;
  return null;
}

/** Non-empty path segments, so `/orders/new` is deeper (more specific) than `/orders`. */
function depth(pattern: string): number {
  return pattern.split('/').filter((segment) => segment.length > 0).length;
}

/** Every server-action name documented across all entries, de-duplicated. */
export function coveredActionNames(entries: readonly RunbookEntry[]): ReadonlySet<string> {
  const covered = new Set<string>();
  for (const entry of entries) {
    for (const name of entry.covers) covered.add(name);
  }
  return covered;
}

/**
 * The guarded action names that NO entry documents — the CI gate's whole job (§2.4, AC-3/AC-4).
 *
 * It takes the actions as `{ id, guarded }` — the exact shape `listActions()` exposes — so the
 * check reads the LIVE registry and bites on an action added later with no edit to the caller. An
 * UNGUARDED action with no entry is fine and never appears here (§6). The result is sorted so the
 * failure message is stable.
 */
export function uncoveredGuardedActions(
  actions: readonly { readonly id: string; readonly guarded: boolean }[],
  covered: ReadonlySet<string>,
): readonly string[] {
  return actions
    .filter((action) => action.guarded && !covered.has(action.id))
    .map((action) => action.id)
    .sort((a, b) => a.localeCompare(b));
}
