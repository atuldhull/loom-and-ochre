import { MEDIA_ROLE_ORDER, type MediaRole } from '@repo/core';

/**
 * ui/products/media/media-roles-copy — the eight media roles as a CHECKLIST with one plain reason
 * each (phase 35h §2.3; FR-PDP-002). NOT a bare dropdown of enum values: a reason, in Aarti's voice,
 * for WHY the customer needs each shot.
 *
 * The role VALUES and their ORDER are core's (`MEDIA_ROLE_ORDER`) — this module NEVER writes a role
 * identifier as a string literal (the gate's closed list lives in core and nowhere else; the console
 * must not re-plant it — `tests/ci/phase-35f-gate-single-source.test.ts`). The copy below is a
 * POSITIONAL array aligned to `MEDIA_ROLE_ORDER`, so a role only ever arrives here as
 * `MEDIA_ROLE_ORDER[i]`. `required` marks the shots the publish gate insists on (35c conditions 1 +
 * 11): the lead photograph, the texture close-up, and one of the two scale shots.
 */

export type MediaRoleCopy = {
  readonly role: MediaRole;
  readonly label: string;
  readonly reason: string;
  readonly required: boolean;
};

type RoleText = { readonly label: string; readonly reason: string; readonly required: boolean };

/**
 * Aligned, position by position, to the LOCKED `MEDIA_ROLE_ORDER` (core §8.2 #9):
 *   [0] the lead photograph          [1] in a room, to scale     [2] in a hand / on a body
 *   [3] close up on the texture      [4] the back / edges / signature
 *   [5] the maker's mark             [6] a glimpse of the making [7] how it arrives
 */
const COPY_IN_ORDER: readonly RoleText[] = [
  {
    label: 'The lead photograph',
    reason: 'The one image a shopper sees first, in the grid and at the top of the page. Every piece needs it.',
    required: true,
  },
  {
    label: 'In a room, to scale',
    reason: 'So a stylist can tell how big it really is — on a wall, a shelf, against a chair.',
    required: false,
  },
  {
    label: 'In a hand or on a body',
    reason: 'A human next to it answers “how large, how heavy?” better than any measurement.',
    required: false,
  },
  {
    label: 'Close up on the texture',
    reason: 'The weave, the brushwork, the grain — the detail a collector leans in for. Required.',
    required: true,
  },
  {
    label: 'The back, the edges, the signature',
    reason: 'Honesty about the whole object — the finish, the edges, where you signed it.',
    required: false,
  },
  {
    label: 'Your maker’s mark',
    reason: 'The stamp or mark that says this came from your hands, not a factory.',
    required: false,
  },
  {
    label: 'A glimpse of the making',
    reason: 'A work-in-progress shot lets a buyer feel the hours that went in.',
    required: false,
  },
  {
    label: 'How it arrives',
    reason: 'How you wrap and send it — reassurance it will arrive safely, and beautifully.',
    required: false,
  },
];

/** The eight roles, in `MEDIA_ROLE_ORDER`, each with its label + reason + whether the gate needs it. */
export const MEDIA_ROLES_COPY: readonly MediaRoleCopy[] = MEDIA_ROLE_ORDER.map((role, index) => ({
  role,
  label: COPY_IN_ORDER[index]?.label ?? role,
  reason: COPY_IN_ORDER[index]?.reason ?? '',
  required: COPY_IN_ORDER[index]?.required ?? false,
}));

/**
 * The two scale shots — one of them is required to publish (35c condition 11). They are the 2nd and
 * 3rd entries in the locked order; derived by index so no role literal is written in the console.
 */
export const SCALE_ROLES: readonly MediaRole[] = [MEDIA_ROLE_ORDER[1], MEDIA_ROLE_ORDER[2]];

const LABEL_BY_ROLE = new Map<MediaRole, string>(
  MEDIA_ROLES_COPY.map((entry) => [entry.role, entry.label]),
);

/** The short label for one role (for a picker option, a card caption). */
export function roleLabel(role: MediaRole): string {
  return LABEL_BY_ROLE.get(role) ?? role;
}
