import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActionResult } from '@repo/core/actions';

import { ConsoleForm, type ConsoleFormField } from '../../apps/console/src/ui/console-form/console-form';

/**
 * The stale-version conflict UI — jsdom half of phase 34d §2.4 (FR-ADMIN-035 / §24.3.13, ADM-006,
 * SM-12). The dialog REUSES the `ActionFailure` `STALE_VERSION` shape verbatim
 * (`{ current: { value, version }, submitted: { value }, changedBy, changedAt }`); here we prove it
 * shows both values (attributed and timed) and that `Keep mine` / `Keep the newer one` / `Cancel`
 * behave as specified — never last-write-wins. Focus-trap/Esc/inert are the browser's job, proven
 * in the axe/e2e specs.
 */

type ProductEntity = {
  readonly version: number;
  readonly title: string;
  readonly subtitle: string | null;
  readonly descriptionHtml: string | null;
  readonly storyHtml: string | null;
  readonly materialsDeclaration: string;
};

type Submit = (payload: Record<string, unknown>) => Promise<ActionResult<ProductEntity>>;

const FIELDS: readonly ConsoleFormField[] = [
  { name: 'title', label: 'Title', kind: 'text', initialValue: 'Old title' },
];

const CONFLICT: ActionResult<ProductEntity> = {
  ok: false,
  code: 'STALE_VERSION',
  current: { value: { title: 'The saved title' }, version: 9 },
  submitted: { value: { title: 'My typed title' } },
  changedBy: 'Chrome on Android',
  // 08:14 UTC — the dialog formats it in the reader's own locale.
  changedAt: '2026-07-25T08:14:00.000Z',
  message: 'This changed while you were editing.',
};

const RESAVED: ActionResult<ProductEntity> = {
  ok: true,
  entity: {
    version: 10,
    title: 'My typed title',
    subtitle: null,
    descriptionHtml: null,
    storyHtml: null,
    materialsDeclaration: '',
  },
  auditId: 'a2',
};

function renderForm(submit: Submit) {
  return render(
    <ConsoleForm<ProductEntity>
      formId="conflict-form"
      fields={FIELDS}
      expectedVersion={3}
      extraPayload={{ productId: 'prod-1' }}
      submit={submit}
    />,
  );
}

async function provokeConflict(submit: Submit): Promise<void> {
  renderForm(submit);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My typed title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  // Wait until the dialog is actually OPEN (its buttons accessible), not merely mounted — the
  // open effect runs after mount, so a role query is the honest "the modal is up" signal.
  await screen.findByRole('button', { name: 'Cancel' });
}

function titleValue(): string {
  const el = screen.getByLabelText('Title');
  return el instanceof HTMLInputElement ? el.value : '';
}

beforeEach(() => {
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('STALE_VERSION → the dialog shows BOTH values, attributed and timed', () => {
  it('renders what she typed AND the saved value, with "changed by … at …"', async () => {
    await provokeConflict(vi.fn<Submit>(() => Promise.resolve(CONFLICT)));

    const text = document.body.textContent ?? '';
    expect(text).toContain('My typed title'); // hers
    expect(text).toContain('The saved title'); // theirs
    expect(text).toContain('changed by Chrome on Android'); // attribution
    expect(text).toMatch(/changed by Chrome on Android at \d{2}:\d{2}/); // and timed
  });

  it('the stale save is refused: submit ran exactly once, never a silent overwrite', async () => {
    const submit = vi.fn<Submit>(() => Promise.resolve(CONFLICT));
    await provokeConflict(submit);
    expect(submit).toHaveBeenCalledTimes(1); // no auto-resave, no last-write-wins
  });
});

describe('the three choices — never last-write-wins', () => {
  it('Keep mine re-saves the typed values against the CURRENT version (guard applies again)', async () => {
    const submit = vi.fn<Submit>();
    submit.mockResolvedValueOnce(CONFLICT).mockResolvedValueOnce(RESAVED);
    await provokeConflict(submit);

    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));

    const secondCall = submit.mock.calls[1];
    if (secondCall === undefined) throw new Error('expected a second submit call');
    const resave = secondCall[0];
    // Re-saved against the CURRENT version (9), not the stale 3 she first read.
    expect(resave.expectedVersion).toBe(9);
    expect(resave.title).toBe('My typed title');
  });

  it('Keep the newer one discards the local edit, takes the saved value, and writes NOTHING', async () => {
    const submit = vi.fn<Submit>(() => Promise.resolve(CONFLICT));
    await provokeConflict(submit);

    fireEvent.click(screen.getByRole('button', { name: 'Keep the newer one' }));
    await waitFor(() => {
      expect(screen.queryByText('This changed while you were editing')).toBeNull();
    });
    expect(titleValue()).toBe('The saved title');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('Cancel leaves both the DB and the typed text untouched', async () => {
    const submit = vi.fn<Submit>(() => Promise.resolve(CONFLICT));
    await provokeConflict(submit);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('This changed while you were editing')).toBeNull();
    });
    expect(titleValue()).toBe('My typed title');
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
