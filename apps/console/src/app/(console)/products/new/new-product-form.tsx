'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

import type { CategoryGroup } from '../../../../server/product-categories';

/**
 * The three-question start's client half (phase 35f §2.2): name · kind · category, never forty empty
 * fields. It POSTs to `/api/admin/product/create` (the EXISTING `product.create` action) and, on
 * success, redirects to the new DRAFT's editor. The form imports NO server action directly — the
 * transport is a same-origin `fetch`, exactly as `<ConsoleForm>`'s consumer wires its own.
 *
 * **Exactly four kinds, and only four** (§2.2). The fifth AvailabilityType, `SOLD_ARCHIVED`, is a
 * state a piece is sold INTO, never one it is created in — offering it here would let Aarti create a
 * piece that is already sold, so it is absent. `MADE_TO_ORDER` and `PRE_ORDER` are offered but the
 * action refuses them HONESTLY (their capacity / release-date panel is phase 36); that refusal is
 * shown in the owner's own words, never swallowed.
 */

type Kind = 'ONE_OF_A_KIND' | 'LIMITED_STOCK' | 'MADE_TO_ORDER' | 'PRE_ORDER';

/** One plain customer-facing line per kind — UI copy, not a rule. */
const KINDS: readonly { readonly value: Kind; readonly label: string; readonly line: string }[] = [
  {
    value: 'ONE_OF_A_KIND',
    label: 'One of a kind',
    line: 'A single, unique piece. Once it sells, it is gone.',
  },
  {
    value: 'LIMITED_STOCK',
    label: 'Small batch',
    line: 'A handful of near-identical pieces made together.',
  },
  {
    value: 'MADE_TO_ORDER',
    label: 'Made to order',
    line: 'Made freshly for each buyer, to a turnaround you set.',
  },
  {
    value: 'PRE_ORDER',
    label: 'Pre-order',
    line: 'Sold now, made and shipped after a release date you set.',
  },
];

type CreateResult =
  | { readonly ok: true; readonly entity: { readonly id: string } }
  | { readonly ok: false; readonly message?: string };

const CREATE_PATH = '/api/admin/product/create';

function newIdempotencyKey(): string {
  const globalCrypto = typeof globalThis.crypto === 'undefined' ? undefined : globalThis.crypto;
  if (globalCrypto?.randomUUID !== undefined) return globalCrypto.randomUUID();
  return `idem-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

export function NewProductForm({ groups }: { readonly groups: readonly CategoryGroup[] }) {
  const router = useRouter();
  const nameId = useId();
  const categoryId = useId();
  const kindGroupId = useId();

  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<Kind>('ONE_OF_A_KIND');
  const [category, setCategory] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const noCategories = groups.length === 0;
  const cannotSubmit = submitting || title.trim().length === 0 || category === '' || noCategories;

  async function onSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (cannotSubmit) return;
    setSubmitting(true);
    setError(null);

    let result: CreateResult | null = null;
    try {
      const response = await fetch(CREATE_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          availabilityType: kind,
          categoryId: category,
          idempotencyKey: newIdempotencyKey(),
        }),
      });
      result = response.status === 404 ? { ok: false } : ((await response.json()) as CreateResult);
    } catch {
      result = null;
    }

    if (result === null) {
      setSubmitting(false);
      setError("That didn't go through. Try again.");
      return;
    }
    if (!result.ok) {
      setSubmitting(false);
      setError(result.message ?? "I couldn't start this piece. Try again.");
      return;
    }

    // Success — land in the editor. Keep `submitting` true so the button stays disabled through
    // the navigation (no double create on a slow connection).
    router.push(`/products/${result.entity.id}`);
  }

  return (
    <form
      className="new-product"
      onSubmit={(event) => {
        void onSubmit(event);
      }}
      noValidate
    >
      <div className="new-product__field">
        <label className="new-product__label" htmlFor={nameId}>
          What is this piece called?
        </label>
        <input
          id={nameId}
          className="new-product__input"
          type="text"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
          }}
          autoComplete="off"
        />
      </div>

      <fieldset className="new-product__field" aria-describedby={`${kindGroupId}-note`}>
        <legend className="new-product__label">What kind of piece is it?</legend>
        <div className="new-product__kinds">
          {KINDS.map((option) => {
            const optionId = `${kindGroupId}-${option.value}`;
            return (
              <div key={option.value} className="new-product__kind">
                <input
                  id={optionId}
                  type="radio"
                  name="kind"
                  value={option.value}
                  checked={kind === option.value}
                  onChange={() => {
                    setKind(option.value);
                  }}
                />
                <label htmlFor={optionId} className="new-product__kind-body">
                  <span className="new-product__kind-label">{option.label}</span>
                  <span className="new-product__kind-line">{option.line}</span>
                </label>
              </div>
            );
          })}
        </div>
        <p id={`${kindGroupId}-note`} className="new-product__note">
          The kind is set now and is not editable in the editor. Changing it later is a separate step
          that is still being built.
        </p>
      </fieldset>

      <div className="new-product__field">
        <label className="new-product__label" htmlFor={categoryId}>
          Which shelf does it belong on?
        </label>
        {noCategories ? (
          <p className="new-product__note">
            There are no categories to file this under yet. Add one in Taxonomy first.
          </p>
        ) : (
          <select
            id={categoryId}
            className="new-product__input"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
            }}
          >
            <option value="" disabled>
              Choose the exact category…
            </option>
            {groups.map((group) => (
              <optgroup key={group.parentTitle} label={group.parentTitle}>
                {group.leaves.map((leaf) => (
                  <option key={leaf.id} value={leaf.id}>
                    {leaf.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
        <p className="new-product__note">
          Exactly one category — the specific shelf, not the whole department.
        </p>
      </div>

      <div className="new-product__actions">
        <button
          type="submit"
          className="console-form__button console-form__button--primary"
          disabled={cannotSubmit}
        >
          {submitting ? 'Starting…' : 'Start this piece'}
        </button>
      </div>

      {error !== null && (
        <p className="new-product__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
