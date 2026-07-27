// Test stub for the `server-only` package (phase 12B).
//
// `server-only`'s default export THROWS at import time — that is how it fences server modules
// out of the client bundle. Under Next it resolves to an empty module via the `react-server`
// export condition; under Vitest (plain Node, no react-server condition) it would throw and
// take down every content spec at import. The `content` project aliases `server-only` to this
// empty stub so the adapter files (which correctly carry `import 'server-only'`) can be unit
// tested. The real guard is still enforced in the Next build — see AC 6.
export {};
