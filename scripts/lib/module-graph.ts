import fs from 'node:fs';
import path from 'node:path';

/**
 * A static import-graph walker, shared by the three phase-30c bundle assertions
 * (`SEC-201`, `SEC-207`, canon §6 rule 7).
 *
 * WHY STATIC SOURCE AND NOT THE WEBPACK/TURBOPACK OUTPUT: the assertion has to name the
 * OFFENDING FILE AND THE IMPORT CHAIN. A minified chunk cannot be attributed to a source file,
 * and a gate that only runs after a four-minute production build is a gate nobody runs before
 * pushing. So the walk starts at the same entries Next starts at — every route file in the app
 * directory, cross-checked against the built route manifest when one is present — and follows
 * every `import`, `export … from`, `import()` and `require()` through the workspace.
 *
 * `node_modules` is deliberately NOT walked: the boundary this repo defends is between its own
 * packages (`apps/console`, `packages/core/src/admin-auth`), and a third-party package cannot
 * import them.
 */

export type WorkspacePackage = {
  readonly name: string;
  readonly dir: string;
  /** The package.json `exports` map, subpath → target. `null` when the package declares none. */
  readonly exports: Readonly<Record<string, string>> | null;
};

export type ModuleGraph = {
  /** Absolute path → the file that first imported it. `null` marks an entry point. */
  readonly parents: ReadonlyMap<string, string | null>;
  /** Every reachable file, absolute paths. */
  readonly files: readonly string[];
  /** Specifiers we could not resolve to a file, keyed by the file that wrote them. */
  readonly unresolved: readonly { readonly file: string; readonly specifier: string }[];
  /** Every raw specifier seen, keyed by the importing file. */
  readonly specifiers: ReadonlyMap<string, readonly string[]>;
};

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** The directories a workspace package can live in. Mirrors pnpm-workspace.yaml. */
const WORKSPACE_DIRS = ['packages', 'adapters', 'apps'];

/** Turn a path into the repo-relative, forward-slashed form every message prints. */
export function toRelative(root: string, file: string): string {
  return path.relative(root, file).replaceAll('\\', '/');
}

type PackageJson = { readonly name?: unknown; readonly exports?: unknown };

function readPackageJson(dir: string): PackageJson | null {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) return null;
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  return typeof parsed === 'object' && parsed !== null ? parsed : null;
}

function normaliseExports(raw: unknown): Readonly<Record<string, string>> | null {
  if (typeof raw === 'string') return { '.': raw };
  if (typeof raw !== 'object' || raw === null) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/** Every workspace package, by name. `db/` is a workspace member without a parent directory. */
export function loadWorkspacePackages(root: string): ReadonlyMap<string, WorkspacePackage> {
  const found = new Map<string, WorkspacePackage>();
  const candidates: string[] = [path.join(root, 'db')];
  for (const group of WORKSPACE_DIRS) {
    const groupDir = path.join(root, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (entry.isDirectory()) candidates.push(path.join(groupDir, entry.name));
    }
  }
  for (const dir of candidates) {
    const pkg = readPackageJson(dir);
    if (pkg === null || typeof pkg.name !== 'string') continue;
    found.set(pkg.name, { name: pkg.name, dir, exports: normaliseExports(pkg.exports) });
  }
  return found;
}

/** `./x` → `./x.ts` → `./x/index.ts`, in the order a bundler would try them. */
function resolveFile(candidate: string): string | null {
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  for (const extension of SOURCE_EXTENSIONS) {
    const withExtension = `${candidate}${extension}`;
    if (fs.existsSync(withExtension)) return withExtension;
  }
  for (const extension of SOURCE_EXTENSIONS) {
    const asIndex = path.join(candidate, `index${extension}`);
    if (fs.existsSync(asIndex)) return asIndex;
  }
  // A TS import may spell the emitted extension; map it back to source.
  const swapped = candidate.replace(/\.js$/, '.ts');
  if (swapped !== candidate && fs.existsSync(swapped)) return swapped;
  return null;
}

function resolveExportsTarget(
  pkg: WorkspacePackage,
  subpath: string, // '.' or './something'
): string | null {
  if (pkg.exports === null) {
    // No exports map (the Next apps): fall back to a plain path join, which is what a
    // relative import into that app would mean anyway.
    return subpath === '.' ? null : path.join(pkg.dir, subpath);
  }
  const exact = pkg.exports[subpath];
  if (exact !== undefined) return path.join(pkg.dir, exact);
  for (const [pattern, target] of Object.entries(pkg.exports)) {
    if (!pattern.includes('*')) continue;
    const [before = '', after = ''] = pattern.split('*');
    if (subpath.startsWith(before) && subpath.endsWith(after)) {
      const middle = subpath.slice(before.length, subpath.length - after.length);
      return path.join(pkg.dir, target.replace('*', middle));
    }
  }
  return null;
}

/**
 * Resolve one import specifier to a file inside this repo, or `null` when it points outside it
 * (`next`, `react`, `drizzle-orm`, …) or cannot be resolved.
 */
export function resolveSpecifier(
  specifier: string,
  fromFile: string,
  packages: ReadonlyMap<string, WorkspacePackage>,
  aliases: ReadonlyMap<string, string>,
): string | null {
  if (specifier.startsWith('.')) {
    return resolveFile(path.resolve(path.dirname(fromFile), specifier));
  }
  for (const [prefix, target] of aliases) {
    if (specifier.startsWith(prefix)) {
      return resolveFile(path.join(target, specifier.slice(prefix.length)));
    }
  }
  for (const [name, pkg] of packages) {
    if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
    const subpath = specifier === name ? '.' : `./${specifier.slice(name.length + 1)}`;
    const target = resolveExportsTarget(pkg, subpath);
    return target === null ? null : resolveFile(target);
  }
  return null;
}

/**
 * Blank every comment out, keeping the file's exact line structure so a reported line number
 * still points at the right line.
 *
 * A comment is documentation, not code: it is not in the bundle, and this repo REQUIRES the
 * comments that name the boundary — `packages/core/src/index.ts` carries an explanatory note
 * about `ADMIN_GOOGLE_SUBJECT_ALLOWLIST` that phase 30c AC 8 blesses by name. A gate that went
 * red on its own documentation is a gate somebody deletes.
 */
export function stripCommentsPreservingLines(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .replace(
      /(^|[^:'"`\\])\/\/[^\n]*/g,
      (comment, prefix: string) => prefix + ' '.repeat(comment.length - prefix.length),
    );
}

/**
 * Every import specifier in a source file. Comments are stripped first: a boundary named in a
 * `// do not import @repo/core/admin-auth` comment is documentation, not an edge.
 */
export function readSpecifiers(source: string): string[] {
  const code = stripCommentsPreservingLines(source);
  const specifiers: string[] = [];
  const patterns = [
    /\bfrom\s*['"]([^'"\n]+)['"]/g,
    /\bimport\s*['"]([^'"\n]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) specifiers.push(specifier);
    }
  }
  return specifiers;
}

/** Walk the graph breadth-first from `entries`, recording who imported what. */
export function buildModuleGraph(
  root: string,
  entries: readonly string[],
  aliases: ReadonlyMap<string, string> = new Map(),
): ModuleGraph {
  const packages = loadWorkspacePackages(root);
  const parents = new Map<string, string | null>();
  const specifiers = new Map<string, readonly string[]>();
  const unresolved: { file: string; specifier: string }[] = [];
  const queue: string[] = [];

  for (const entry of entries) {
    if (parents.has(entry)) continue;
    parents.set(entry, null);
    queue.push(entry);
  }

  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined) break;
    if (!SOURCE_EXTENSIONS.some((extension) => file.endsWith(extension))) continue;
    const found = readSpecifiers(fs.readFileSync(file, 'utf8'));
    specifiers.set(file, found);
    for (const specifier of found) {
      const resolved = resolveSpecifier(specifier, file, packages, aliases);
      if (resolved === null) {
        // Only OUR specifiers matter: a bare `react` is outside the boundary by definition.
        if (specifier.startsWith('.') || specifier.startsWith('@repo/')) {
          unresolved.push({ file, specifier });
        }
        continue;
      }
      if (parents.has(resolved)) continue;
      parents.set(resolved, file);
      queue.push(resolved);
    }
  }

  return { parents, files: [...parents.keys()], unresolved, specifiers };
}

/** The chain from the route entry down to `file`, oldest first, repo-relative. */
export function importChain(graph: ModuleGraph, root: string, file: string): string[] {
  const chain: string[] = [];
  let current: string | undefined = file;
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    chain.unshift(toRelative(root, current));
    current = graph.parents.get(current) ?? undefined;
  }
  return chain;
}

/** Next's route files. Everything else in `app/` is only reachable through one of these. */
const ROUTE_FILE_NAMES = new Set([
  'page',
  'layout',
  'route',
  'template',
  'loading',
  'error',
  'global-error',
  'not-found',
  'default',
  'sitemap',
  'robots',
  'manifest',
  'opengraph-image',
  'twitter-image',
  'icon',
  'apple-icon',
  // Behind `experimental.authInterrupts` today, but a file Next renders as its own entry the
  // moment the flag is on. Cheaper to walk it now than to discover it is unwalked later.
  'forbidden',
  'unauthorized',
]);

function walkDirectory(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkDirectory(full));
    else out.push(full);
  }
  return out;
}

/**
 * Every route entry of a Next app: the app-directory special files, plus `proxy.ts` /
 * `middleware.ts`, `instrumentation.ts` and `instrumentation-client.ts`, which Next builds as
 * entries of their own.
 *
 * `instrumentation-client.ts` is in this list because it is the ONE app-level entry that has no
 * route-manifest key and still ships to the BROWSER: a module imported only from there is
 * reachable from the public origin but invisible to the manifest cross-check below. It is
 * exactly the shape of hole this walk exists to close.
 */
const APP_LEVEL_ENTRY_NAMES = [
  'proxy',
  'middleware',
  'instrumentation',
  'instrumentation-client',
] as const;

export function collectRouteEntries(appRoot: string): string[] {
  const entries: string[] = [];
  for (const file of walkDirectory(path.join(appRoot, 'src', 'app'))) {
    const extension = path.extname(file);
    if (!SOURCE_EXTENSIONS.includes(extension)) continue;
    if (ROUTE_FILE_NAMES.has(path.basename(file, extension))) entries.push(file);
  }
  for (const name of APP_LEVEL_ENTRY_NAMES) {
    for (const extension of SOURCE_EXTENSIONS) {
      const file = path.join(appRoot, 'src', `${name}${extension}`);
      if (fs.existsSync(file)) entries.push(file);
    }
  }
  return entries;
}

/**
 * The built route manifest, when a build is present: `{ "<app-dir path>": "<url path>" }`.
 * It is the authority on what Next actually shipped, so the walk cross-checks against it —
 * a route in the manifest that the filesystem walk missed is itself a failure.
 */
export function readRouteManifest(appRoot: string): Readonly<Record<string, string>> | null {
  const file = path.join(appRoot, '.next', 'app-path-routes-manifest.json');
  if (!fs.existsSync(file)) return null;
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

/**
 * Manifest keys Next synthesises with no source file of ours (`/_not-found/page`,
 * `/_global-error/page`). Anything else must exist on disk and be in the entry set.
 */
export function manifestEntriesMissingFromWalk(
  appRoot: string,
  manifest: Readonly<Record<string, string>>,
  entries: readonly string[],
): string[] {
  const entrySet = new Set(entries.map((file) => file.replaceAll('\\', '/')));
  const missing: string[] = [];
  for (const key of Object.keys(manifest)) {
    // A static image metadata file (`app/icon.png`, `app/apple-icon.png`, `favicon.ico`, …) is
    // served as `/<file>/route`, but it is an image, not code: there is no module to walk.
    const staticFile = /^(\/.*\.(?:png|jpe?g|gif|ico|svg|webp))\/route$/.exec(key)?.[1];
    if (
      staticFile !== undefined &&
      fs.existsSync(path.join(appRoot, 'src', 'app', staticFile))
    ) {
      continue;
    }
    // Next stores a route segment that must START with a literal underscore as `%5F` on disk (its
    // private-folder escape: a bare `_dev` folder is a PRIVATE folder, excluded from routing, so a
    // real `/_dev/…` route lives in a `%5Fdev` folder). The manifest key is decoded (`/_dev/…`), so
    // the source lookup tries the decoded path first and the `%5F`-encoded path as a fallback.
    const encodedKey = key.replaceAll('/_', '/%5F');
    const bases = [key, encodedKey].map((candidate) =>
      path.join(appRoot, 'src', 'app', candidate).replaceAll('\\', '/'),
    );
    const onDisk = bases
      .flatMap((base) => SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`))
      .find((candidate) => fs.existsSync(candidate));
    if (onDisk === undefined) {
      if (!key.startsWith('/_')) missing.push(key);
      continue;
    }
    if (!entrySet.has(onDisk)) missing.push(key);
  }
  return missing;
}
