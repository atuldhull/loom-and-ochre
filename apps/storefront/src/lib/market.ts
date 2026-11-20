import { env } from '../env';

/**
 * The storefront's primary market — the country a visitor is assumed to be in when the edge
 * gives no geo header, and the country the structured data (shipping, returns) is written for.
 * A USD storefront is the US-facing launch; otherwise the India-first default stands.
 */
export const PRIMARY_MARKET: 'US' | 'IN' = env.NEXT_PUBLIC_DEFAULT_CURRENCY === 'USD' ? 'US' : 'IN';
