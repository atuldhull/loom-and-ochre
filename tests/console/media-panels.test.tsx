import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AltTextPanel } from '../../apps/console/src/ui/products/media/alt-text-panel';
import {
  MediaQueuePanel,
  type AttachedMedia,
} from '../../apps/console/src/ui/products/media/media-queue-panel';
import type { QueueItemView } from '../../apps/console/src/ui/products/media/use-media-queue';

/**
 * Phase 35h — the two media panels, rendered in jsdom with no browser upload, no IndexedDB and no
 * Cloudinary. They prove the RENDER contract of criteria 3 (alt named by position), 5 (the "too
 * small to zoom" line; a null zoom asset is NOT an error), 8 (keyboard reorder controls exist) and
 * 9 (honest, counted failures + Retry). The live pipeline is proved end-to-end by the e2e specs.
 */

afterEach(cleanup);

function item(over: Partial<QueueItemView> & { clientQueueId: string }): QueueItemView {
  return {
    uploadId: `u-${over.clientQueueId}`,
    originalFilename: `${over.clientQueueId}.jpg`,
    status: 'UPLOADED',
    attached: false,
    cloudinaryPublicId: `products/p/${over.clientQueueId}`,
    width: 3000,
    height: 2000,
    dominantHex: '#334455',
    errorMessage: null,
    hasLocalFile: false,
    progress: 1,
    ...over,
  };
}

function attached(over: Partial<AttachedMedia> & { id: string }): AttachedMedia {
  return {
    role: 'HERO',
    altText: 'A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.',
    width: 3000,
    height: 2000,
    dominantHex: '#334455',
    zoomAssetPublicId: null,
    position: 0,
    version: 1,
    ...over,
  };
}

const NOOP = (): void => {};

function renderQueue(over: Partial<Parameters<typeof MediaQueuePanel>[0]> = {}) {
  return render(
    <MediaQueuePanel
      items={[]}
      attached={[]}
      failure={null}
      inFlight={0}
      uploadsUnavailable={null}
      onChoose={NOOP}
      onRetry={NOOP}
      onRetryAll={NOOP}
      onReorder={NOOP}
      onDelete={NOOP}
      busy={false}
      locked={false}
      lockedReason="locked"
      {...over}
    />,
  );
}

describe('MediaQueuePanel — entry points and the eight roles (35h §2.3)', () => {
  it('offers the two DISTINCT entry points (ADM-046)', () => {
    renderQueue();
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Choose from photos' })).toBeTruthy();
  });

  it('renders all eight roles as a checklist with a reason each (FR-PDP-002)', () => {
    renderQueue();
    expect(screen.getByText('The lead photograph')).toBeTruthy();
    expect(screen.getByText('Close up on the texture')).toBeTruthy();
    expect(screen.getByText('How it arrives')).toBeTruthy();
    // A reason, not a bare enum value.
    expect(screen.getByText(/The one image a shopper sees first/)).toBeTruthy();
  });
});

describe('MediaQueuePanel — honest failures (35h §2.2, criterion 9)', () => {
  it('shows "2 of 8 photos didn\'t upload. Retry?" and an individual Retry per failed file', () => {
    const onRetry = vi.fn();
    renderQueue({
      items: [
        item({ clientQueueId: 'a', status: 'FAILED', errorMessage: 'The network dropped.', hasLocalFile: true }),
      ],
      failure: { failedCount: 2, total: 8, message: "2 of 8 photos didn't upload. Retry?" },
      onRetry,
    });
    expect(screen.getByText("2 of 8 photos didn't upload. Retry?")).toBeTruthy();
    expect(screen.getByText('The network dropped.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledWith('a');
  });

  it('reports real progress for an uploading file (no fake spinner)', () => {
    renderQueue({
      items: [item({ clientQueueId: 'b', status: 'UPLOADING', progress: 0.42, hasLocalFile: true })],
      inFlight: 1,
    });
    expect(screen.getByText('42%')).toBeTruthy();
    expect(screen.getByText('Uploading 1 photo…')).toBeTruthy();
  });
});

describe('MediaQueuePanel — the gallery: zoom state and keyboard reorder (criteria 5, 8)', () => {
  it('renders the "too small to zoom" line for a zoom-eligible photo under 2,000px', () => {
    renderQueue({ attached: [attached({ id: 'm1', role: 'HERO', width: 1200, height: 900 })] });
    expect(screen.getByText(/too small to zoom/i)).toBeTruthy();
  });

  it('does NOT render a zoom error for a large photo with a null zoomAssetPublicId (a normal state)', () => {
    renderQueue({
      attached: [attached({ id: 'm2', role: 'HERO', width: 3000, height: 2000, zoomAssetPublicId: null })],
    });
    expect(screen.queryByText(/too small to zoom/i)).toBeNull();
  });

  it('offers a keyboard reorder alternative: Move up / Move down / Position (WCAG 2.5.7)', () => {
    renderQueue({
      attached: [
        attached({ id: 'm1', role: 'HERO', position: 0 }),
        attached({ id: 'm2', role: 'TEXTURE_MACRO', position: 1 }),
      ],
    });
    expect(screen.getAllByRole('button', { name: /Move .* up/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Move .* down/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('combobox', { name: /Position of/ }).length).toBe(2);
  });

  it('Move down reorders through onReorder with an explicit id list (not a drag event)', () => {
    const onReorder = vi.fn();
    renderQueue({
      attached: [
        attached({ id: 'm1', role: 'HERO', position: 0 }),
        attached({ id: 'm2', role: 'TEXTURE_MACRO', position: 1 }),
      ],
      onReorder,
    });
    const downButtons = screen.getAllByRole('button', { name: /Move .* down/ });
    fireEvent.click(downButtons[0]!);
    expect(onReorder).toHaveBeenCalledWith(['m2', 'm1']);
  });
});

describe('AltTextPanel — alt text at the field (35h §2.4, criteria 3, 4)', () => {
  const TITLE = 'Indigo Fields No. 7';

  function renderAlt(over: Partial<Parameters<typeof AltTextPanel>[0]> = {}) {
    return render(
      <AltTextPanel
        waiting={[item({ clientQueueId: 'w1', status: 'UPLOADED', attached: false })]}
        productTitle={TITLE}
        onAttach={vi.fn(() => Promise.resolve({ ok: true } as const))}
        locked={false}
        lockedReason="locked"
        {...over}
      />,
    );
  }

  it('marks a just-landed photo "Needs alt text" and shows the ADM-047 helper', () => {
    renderAlt();
    expect(screen.getByText('Needs alt text')).toBeTruthy();
    expect(screen.getAllByText(/Describe what is in the photograph, as if to someone on the phone/).length).toBeGreaterThan(0);
  });

  it('hints, by position, when the description just repeats the title (client help; the action enforces)', () => {
    renderAlt();
    const textarea = screen.getByLabelText('Description (alt text)');
    fireEvent.change(textarea, { target: { value: TITLE } });
    expect(screen.getByText(/Photo 1's description just repeats the title/)).toBeTruthy();
  });

  it('attaches with the chosen role and alt text through media.upload', () => {
    const onAttach = vi.fn(() => Promise.resolve({ ok: true } as const));
    renderAlt({ onAttach });
    fireEvent.change(screen.getByLabelText('What does this photo show?'), { target: { value: 'HERO' } });
    fireEvent.change(screen.getByLabelText('Description (alt text)'), {
      target: { value: 'A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add this photo to the piece' }));
    expect(onAttach).toHaveBeenCalledWith(
      'u-w1',
      'HERO',
      'A charcoal wool shawl folded on a wooden bench, its fringe catching low sun.',
    );
  });

  it('surfaces the server’s rejection per photograph (the action is the enforcer)', async () => {
    const onAttach = vi.fn(() =>
      Promise.resolve({ ok: false as const, message: 'The description cannot just be the title.' }),
    );
    renderAlt({ onAttach });
    fireEvent.change(screen.getByLabelText('What does this photo show?'), { target: { value: 'HERO' } });
    fireEvent.change(screen.getByLabelText('Description (alt text)'), { target: { value: 'something long enough here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add this photo to the piece' }));
    expect(await screen.findByText('The description cannot just be the title.')).toBeTruthy();
  });

  it('given nothing waiting, says so honestly rather than showing an empty form', () => {
    render(
      <AltTextPanel
        waiting={[]}
        productTitle={TITLE}
        onAttach={vi.fn(() => Promise.resolve({ ok: true } as const))}
        locked={false}
        lockedReason="locked"
      />,
    );
    expect(screen.getByText(/No photographs are waiting for a description/)).toBeTruthy();
  });

  it('keeps `within` available for scoping (guards against a duplicate-text false pass)', () => {
    renderAlt();
    const list = screen.getByRole('list');
    expect(within(list).getByText('Photo 1')).toBeTruthy();
  });
});
