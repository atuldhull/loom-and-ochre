/**
 * The one honest 429 line, verbatim from PRD §19.11.1: "Every 429 carries `Retry-After` and an
 * honest, human message (*Too many tries. Give it a minute.*)". Phase 49B §2.2 fixes it verbatim
 * as the shared `RATE_LIMITED` copy — the same string on the CSP-report route, the enquiry 429 and
 * every write `enforce()` guards, so the whole shop tells a rate-limited visitor ONE story.
 *
 * Client-safe and dependency-free ON PURPOSE: the server limiter (`lib/rate-limit.ts`, which pulls
 * in Postgres and Upstash) and the client contact form (`copy.ts`) both import it, and a
 * `'use client'` component must be able to without dragging a database driver into the browser
 * bundle.
 */
export const RATE_LIMITED_MESSAGE = 'Too many tries. Give it a minute.';
