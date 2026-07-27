import { defineConfig } from 'sanity';

import { schemaTypes } from './schema';

/**
 * The Sanity configuration — the content model, exported as a config (phase 12A §2.1).
 *
 * This phase EXPORTS the config; it does NOT mount a Studio. There is no `/studio` and no
 * `/cms` route: the admin origin does not exist until phase 30, and no phase currently
 * claims the Studio mount (escalated as an unowned gap — phase 12A §8).
 *
 * Sanity stays on its honest UNCONFIGURED defaults — no real account, no invented project
 * id or token. `projectId`/`dataset` are placeholders; 12B introduces the `SANITY_*` env
 * vars and the real values. This file reads no environment and makes no network call.
 * The workspace title uses the `{{BRAND}}` placeholder — the brand name is never
 * hard-coded (decision D3).
 */
export default defineConfig({
  name: 'default',
  title: '{{BRAND}}',
  projectId: 'unconfigured',
  dataset: 'unconfigured',
  schema: {
    types: schemaTypes,
  },
});
