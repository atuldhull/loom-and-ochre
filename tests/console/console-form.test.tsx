import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActionResult } from '@repo/core/actions';

import { ConsoleForm, type ConsoleFormField } from '../../apps/console/src/ui/console-form/console-form';

/**
 * ConsoleForm behaviour — the jsdom half of phase 34d (§2.1–§2.3; FR-STUDIO-092, NFR-ADM-06,
 * SM-07/ADM-008, A11Y-ADM-07). The FR-STUDIO-092 audit-log matrix and the conflict flow are proven
 * end-to-end against real rows in `apps/console/e2e/console-*.spec.ts`; here we prove the component
 * contract with no browser and no database: no autosave, the envelope, the idempotency key, the
 * offline/locked disabling with the reason in text, and the guarded-field cache exclusion.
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

const OK: ActionResult<ProductEntity> = {
  ok: true,
  entity: {
    version: 4,
    title: '',
    subtitle: null,
    descriptionHtml: null,
    storyHtml: null,
    materialsDeclaration: '',
  },
  auditId: 'a1',
};

const FIELDS: readonly ConsoleFormField[] = [
  { name: 'title', label: 'Title', kind: 'text', initialValue: 'Indigo Fields No. 7' },
  { name: 'subtitle', label: 'Subtitle', kind: 'text', initialValue: 'A winter field' },
  { name: 'materialsDeclaration', label: 'Materials', kind: 'textarea', initialValue: 'Oil on canvas', guarded: true },
];

function okSubmit(): ReturnType<typeof vi.fn<Submit>> {
  return vi.fn<Submit>(() => Promise.resolve(OK));
}

/** The payload of the nth submit call, asserted to exist (keeps strict index access honest). */
function nthPayload(submit: ReturnType<typeof vi.fn<Submit>>, index: number): Record<string, unknown> {
  const call = submit.mock.calls[index];
  if (call === undefined) throw new Error(`expected a submit call at index ${String(index)}`);
  return call[0];
}

function renderForm(
  submit: Submit,
  overrides: Partial<Parameters<typeof ConsoleForm<ProductEntity>>[0]> = {},
) {
  return render(
    <ConsoleForm<ProductEntity>
      formId="test-form"
      fields={FIELDS}
      expectedVersion={3}
      extraPayload={{ productId: 'prod-1' }}
      submit={submit}
      {...overrides}
    />,
  );
}

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
}

function inputValue(label: string | RegExp): string {
  const el = screen.getByLabelText(label);
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : '';
}

beforeEach(() => {
  setOnline(true);
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('FR-STUDIO-092 — nothing autosaves; the only save is the button (or Ctrl/Cmd+S)', () => {
  it('typing then firing blur/focusout/visibilitychange/pagehide/beforeunload/scroll saves NOTHING', () => {
    const submit = okSubmit();
    renderForm(submit);

    const title = screen.getByLabelText('Title');
    fireEvent.change(title, { target: { value: 'A new title' } });

    fireEvent.blur(title);
    fireEvent.focusOut(title);
    fireEvent(document, new Event('visibilitychange'));
    fireEvent(window, new Event('pagehide'));
    fireEvent(window, new Event('beforeunload'));
    fireEvent.scroll(window);

    expect(submit).not.toHaveBeenCalled();
  });

  it('clicking Save submits EXACTLY ONE envelope: expectedVersion + a fresh idempotencyKey + fields', async () => {
    const submit = okSubmit();
    renderForm(submit);

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'A new title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1);
    });
    const payload = nthPayload(submit, 0);
    expect(payload.productId).toBe('prod-1');
    expect(payload.title).toBe('A new title');
    expect(payload.expectedVersion).toBe(3);
    expect(typeof payload.idempotencyKey).toBe('string');
    expect(String(payload.idempotencyKey).length).toBeGreaterThanOrEqual(8);
  });

  it('Ctrl/Cmd+S is exactly equivalent to the button', async () => {
    const submit = okSubmit();
    renderForm(submit);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => {
      expect(submit).toHaveBeenCalledTimes(1);
    });
  });

  it('each fresh submit generates a NEW idempotencyKey (AC-4: a different submit writes again)', async () => {
    const submit = okSubmit();
    renderForm(submit);
    const save = screen.getByRole('button', { name: 'Save' });

    fireEvent.click(save);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    fireEvent.click(save);
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));

    expect(nthPayload(submit, 0).idempotencyKey).not.toBe(nthPayload(submit, 1).idempotencyKey);
  });
});

describe('offline / locked — every mutating control disabled, the reason IN TEXT (parent AC-12)', () => {
  it('offline disables Save and states the reason; a click saves nothing', () => {
    setOnline(false);
    const submit = okSubmit();
    renderForm(submit);

    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(document.body.textContent).toContain('You are offline');

    fireEvent.click(save);
    expect(submit).not.toHaveBeenCalled();
  });

  it('a locked studio disables Save and states the passed-in reason (read server-side, not rebuilt)', () => {
    const submit = okSubmit();
    renderForm(submit, { locked: true, lockedReason: 'The studio is locked.' });

    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.hasAttribute('disabled')).toBe(true);
    expect(document.body.textContent).toContain('The studio is locked.');
  });
});

describe('NFR-ADM-06 vs SM-07 — typed text is brought back; a guarded field never is', () => {
  it('a non-guarded field is cached to sessionStorage; the guarded field is NOT', () => {
    const submit = okSubmit();
    renderForm(submit);

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Edited title' } });
    fireEvent.change(screen.getByLabelText(/Materials/), { target: { value: 'A secret price-like value' } });

    const raw = window.sessionStorage.getItem('console-form:test-form');
    expect(raw).not.toBeNull();
    const draft = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(draft.title).toBe('Edited title');
    // SM-07 / ADM-008: the guarded field is never cached — she retypes it.
    expect(draft.materialsDeclaration).toBeUndefined();
    expect(JSON.stringify(draft)).not.toContain('A secret price-like value');
  });

  it('on return, the typed text is restored with the note; the guarded field keeps its server value', () => {
    window.sessionStorage.setItem(
      'console-form:test-form',
      JSON.stringify({ title: 'Brought-back title', materialsDeclaration: 'should never be restored' }),
    );
    renderForm(okSubmit());

    expect(inputValue('Title')).toBe('Brought-back title');
    expect(document.body.textContent).toContain('I brought back what you had typed.');
    // The guarded field ignores the cache entirely — it shows the server value, not the draft.
    expect(inputValue(/Materials/)).toBe('Oil on canvas');
  });

  it('Discard clears the draft and resets to the server values, and it is not a save', () => {
    window.sessionStorage.setItem(
      'console-form:test-form',
      JSON.stringify({ title: 'Brought-back title' }),
    );
    const submit = okSubmit();
    renderForm(submit);

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(inputValue('Title')).toBe('Indigo Fields No. 7');
    expect(window.sessionStorage.getItem('console-form:test-form')).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });
});

describe('A11Y-ADM-07 — success is role=status, failure is role=alert', () => {
  it('a success renders role="status"', async () => {
    renderForm(okSubmit());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('Saved.');
    });
  });

  it('a non-conflict failure renders role="alert" with the action message', async () => {
    const submit = vi.fn<Submit>(() =>
      Promise.resolve({ ok: false, code: 'INVALID_INPUT', message: "I couldn't save that." }),
    );
    renderForm(submit);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain("I couldn't save that.");
    });
  });
});
