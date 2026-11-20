import type { Currency } from '@repo/core';
import { env } from '@repo/env';

/**
 * The storefront's display currency — the one `VariantPrice` row every public price is read
 * from. `NEXT_PUBLIC_DEFAULT_CURRENCY` (INR by default; USD for the US-facing launch).
 * INR stays the mandatory BASE price either way (the publish gate and DB triggers require it).
 */
export const DISPLAY_CURRENCY: Currency = env.NEXT_PUBLIC_DEFAULT_CURRENCY;

/** Where the studio paints and ships from: the US for the USD build, India otherwise. */
export const STUDIO_COUNTRY: 'US' | 'IN' = env.NEXT_PUBLIC_DEFAULT_CURRENCY === 'USD' ? 'US' : 'IN';
