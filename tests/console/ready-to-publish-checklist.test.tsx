import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GateFailure } from '@repo/core';

import { ReadyToPublishChecklist } from '../../apps/console/src/ui/products/ready-to-publish-checklist';
import {
  ALT_TEXT_PANEL_ID,
  COPY_FORM_ID,
  MEDIA_QUEUE_PANEL_ID,
  PENDING_PANELS_ID,
  TOY_SAFETY_PANEL_ID,
  focusTargetId,
} from '../../apps/console/src/ui/products/gate-focus';

/**
 * Phase 35f — the Ready-to-publish checklist renders `evaluatePublishGate`'s output and re-derives
 * NOTHING (§2.3; ADM-003). Given a `GateFailure[]`, it shows one row per failure, in the gate's
 * exact words, each with a working `Fix this` that moves REAL focus to `fieldPath`. Given `[]`, it
 * says "Ready to publish." and draws NO button (35g builds it — a dead button is worse than none).
 *
 * These prove the component contract with no browser and no gate: the failures are DATA handed in,
 * exactly as the server hands them. The set of codes and the end-to-end focus move are proven
 * against the real gate and real DOM in `apps/console/e2e/console-product-create.spec.ts`.
 */

afterEach(cleanup);

/** A representative slice of the gate's output: an editable-here field and two not-yet fields. */
const FAILURES: readonly GateFailure[] = [
  {
    code: 'STORY_TOO_SHORT',
    message: 'The maker story is too short. Write at least 40 words about how it was made.',
    fieldPath: 'storyHtml',
  },
  {
    code: 'MISSING_HERO_IMAGE',
    message: 'There is no main photograph yet. Every piece needs one lead image before it can go live.',
    fieldPath: 'media',
  },
  {
    code: 'MISSING_INR_PRICE',
    message: 'There is no rupee price yet. Set what this sells for in India before it goes live.',
    fieldPath: 'price.INR',
  },
];

describe('focusTargetId — routing over gate data, never a rule', () => {
  it('routes copy fields to their textarea, the 35g panel fields to their panel, and only the not-yet fields to the pending region', () => {
    expect(focusTargetId('storyHtml')).toBe(`${COPY_FORM_ID}-storyHtml`);
    expect(focusTargetId('descriptionHtml')).toBe(`${COPY_FORM_ID}-descriptionHtml`);
    // 35g built these panels — their fields now focus a real panel element, not "pending".
    expect(focusTargetId('price.INR')).toBe('price-inr');
    expect(focusTargetId('toySafety.certificationDecision')).toBe(TOY_SAFETY_PANEL_ID);
    // 35h built the media panels — a missing photo focuses the queue panel, a per-photo alt-text
    // failure focuses the alt-text panel.
    expect(focusTargetId('media')).toBe(MEDIA_QUEUE_PANEL_ID);
    expect(focusTargetId('media.TEXTURE_MACRO')).toBe(MEDIA_QUEUE_PANEL_ID);
    expect(focusTargetId('mediaUploads')).toBe(MEDIA_QUEUE_PANEL_ID);
    expect(focusTargetId('media.abc-123.altText')).toBe(ALT_TEXT_PANEL_ID);
    // Still not-yet-buildable (36 availability): the honest pending region.
    expect(focusTargetId('quantity')).toBe(PENDING_PANELS_ID);
    expect(focusTargetId('availability')).toBe(PENDING_PANELS_ID);
  });
});

describe('ReadyToPublishChecklist — given failures', () => {
  it('renders one row per failure, in the gate’s exact words, each with a Fix this control', () => {
    render(<ReadyToPublishChecklist failures={FAILURES} />);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(FAILURES.length);

    for (const failure of FAILURES) {
      expect(screen.getByText(failure.message)).toBeTruthy();
    }

    const fixButtons = screen.getAllByRole('button', { name: /^Fix this:/ });
    expect(fixButtons).toHaveLength(FAILURES.length);
  });

  it('Fix this on the story moves REAL focus to the story textarea', () => {
    render(
      <>
        <ReadyToPublishChecklist failures={FAILURES} />
        {/* The CopyPanel's story textarea, id as ConsoleForm mints it. */}
        <textarea id={`${COPY_FORM_ID}-storyHtml`} aria-label="story" />
        <div id={PENDING_PANELS_ID} tabIndex={-1} />
      </>,
    );

    const storyFix = screen.getByRole('button', { name: /maker story is too short/ });
    fireEvent.click(storyFix);

    expect(document.activeElement).toBe(document.getElementById(`${COPY_FORM_ID}-storyHtml`));
  });

  it('Fix this on a missing photograph (35h) moves focus to the media queue panel', () => {
    render(
      <>
        <ReadyToPublishChecklist failures={FAILURES} />
        <section id={MEDIA_QUEUE_PANEL_ID} tabIndex={-1} />
      </>,
    );

    // 35h built the photographs panel — its Fix this now focuses that real panel.
    const mediaFix = screen.getByRole('button', { name: /no main photograph yet/ });
    fireEvent.click(mediaFix);

    expect(document.activeElement).toBe(document.getElementById(MEDIA_QUEUE_PANEL_ID));
  });
});

describe('ReadyToPublishChecklist — given no failures', () => {
  it('says "Ready to publish." with the honest line and draws NO button', () => {
    render(<ReadyToPublishChecklist failures={[]} />);

    expect(screen.getByText('Ready to publish.')).toBeTruthy();
    expect(screen.getByText('The publish button arrives with the rest of the panels.')).toBeTruthy();

    // No Publish button, no Fix this, no button of any kind (35g builds the publish control).
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
  });
});
