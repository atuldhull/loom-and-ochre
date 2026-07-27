import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Phase 1 bans Vitest globals, so `afterEach` is imported like everything else.
afterEach(() => {
  cleanup();
});
