import 'server-only';

import { formatMoney, money, type AvailabilityType, type ProductStatus } from '@repo/core';
import {
  buildImageUrl,
  isCloudinaryConfigured,
  PLP_CARD_WIDTHS,
} from '@repo/adapter-cloudinary/image-url';
import { sql } from 'drizzle-orm';

import { env } from '../env';

import { consoleDatabase } from './database';

/**
 * The Console products list read (phase 35f §2.1).
 *
 * This is the MINIMUM that makes the editor reachable — thumbnail · title · status · availability ·
 * price, and nothing else. The full PAGE-ADM-07 (filters, saved views, sorting, bulk edit) is in no
 * phase's scope and is flagged unassigned in the report; it is deliberately NOT half-built here.
 *
 * A read, not a write path: plain, readable SQL through the console's pooled client, every join
 * filtered `deletedAt IS NULL` (DM-04). Money stays `bigint` minor units until it is formatted once,
 * at presentment, by `core/money` (canon §6 rule 1) — no `Number()` ever touches a `*Minor` value.
 * Unlike the storefront's `catalog-listing` repo this lists EVERY status (DRAFT included): the
 * Console shows the owner her drafts, which the shop never does.
 */

/** One row of the list, already shaped for the view (no ORM row escapes this module). */
export type ConsoleProductRow = {
  readonly id: string;
  readonly title: string;
  readonly status: ProductStatus;
  readonly availabilityType: AvailabilityType;
  /** `₹8,400`, formatted once by `core/money`; `null` when there is no INR price yet. */
  readonly priceLabel: string | null;
  /** A delivery URL for the lead photograph, or `null` when there is none / Cloudinary is off. */
  readonly thumbnailUrl: string | null;
  /** The photograph's human alt text, so the thumbnail is never an empty-alt content image (NN-03). */
  readonly thumbnailAlt: string | null;
};

type Row = {
  id: string;
  title: string;
  status: ProductStatus;
  availabilityType: AvailabilityType;
  priceMinor: string | null;
  cloudinaryPublicId: string | null;
  altText: string | null;
};

/**
 * Every non-deleted Product, newest first. The lead photograph is the HERO if there is one, else the
 * lowest-position live Media; its delivery URL is built by `adapters/cloudinary` (the ONE place the
 * vendor is named) only when the account is configured — otherwise the view renders its placeholder
 * tile, never an `<img>` with a dead `src`.
 */
export async function listConsoleProducts(): Promise<readonly ConsoleProductRow[]> {
  const result = await consoleDatabase.db.execute(sql`
    SELECT
      p."id" AS "id",
      p."title" AS "title",
      p."status" AS "status",
      p."availabilityType" AS "availabilityType",
      vp."priceMinor"::text AS "priceMinor",
      m."cloudinaryPublicId" AS "cloudinaryPublicId",
      m."altText" AS "altText"
    FROM "Product" p
    LEFT JOIN "ProductVariant" v
      ON v."productId" = p."id" AND v."isDefault" = true AND v."deletedAt" IS NULL
    LEFT JOIN "VariantPrice" vp
      ON vp."variantId" = v."id" AND vp."currency" = 'INR' AND vp."deletedAt" IS NULL
    LEFT JOIN LATERAL (
      SELECT "cloudinaryPublicId", "altText"
      FROM "Media"
      WHERE "ownerType" = 'PRODUCT' AND "ownerId" = p."id" AND "deletedAt" IS NULL
      ORDER BY ("role" = 'HERO') DESC, "position" ASC
      LIMIT 1
    ) m ON true
    WHERE p."deletedAt" IS NULL
    ORDER BY p."createdAt" DESC
  `);

  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const configured = isCloudinaryConfigured(cloudName);

  return (result.rows as unknown as readonly Row[]).map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    availabilityType: row.availabilityType,
    priceLabel: row.priceMinor === null ? null : formatMoney(money(BigInt(row.priceMinor), 'INR')),
    thumbnailUrl:
      configured && row.cloudinaryPublicId !== null
        ? buildImageUrl({
            cloudName,
            publicId: row.cloudinaryPublicId,
            preset: 'plp-card',
            width: PLP_CARD_WIDTHS[0],
            format: 'webp',
            colourCritical: false,
          })
        : null,
    thumbnailAlt: row.cloudinaryPublicId !== null ? row.altText : null,
  }));
}
