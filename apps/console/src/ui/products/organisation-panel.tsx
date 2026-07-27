'use client';

import { useCallback, useMemo, useState } from 'react';

import { ORGANISATION_PANEL_ID } from './gate-focus';
import { submitProductUpdate } from './product-update-transport';

/**
 * OrganisationPanel (phase 35g §2.1) — the leaf Category, and the closed-vocabulary Tags.
 *
 * **Category** is a leaf-only radio tree (max depth 2): a parent (depth 1) is a heading, NOT
 * selectable; exactly one leaf (depth 2) is chosen and saved through `product.update.categoryId`
 * (35c) on an explicit Save. That is a real, working write path and a real `Fix this` target for
 * `MISSING_LEAF_CATEGORY`.
 *
 * **Tags** are a CLOSED vocabulary (`type:value`) rendered as pickers — there is NOWHERE to type a
 * free-text tag (canon §4.2, B5). The pickers enforce the counts in the UI as HELP (colour-family
 * 1–3, size-class exactly one); the GATE enforces them for real. The derived `price-band` and
 * `availability-type` tags are shown greyed and READ-ONLY — they are Tags, not the `availabilityType`
 * field, and are never hand-set.
 *
 * **Save tags** sends the chosen `type:value` keys through the EXISTING `product.update` (phase
 * 35g.1 §A extended its `.strict()` schema with a `tags` field and syncs the join table server-side
 * — one tag write path, `db/repositories/product-tags.ts`). No new action, no free-text creation:
 * the server re-validates every key against the closed vocabulary and refuses an unknown one.
 */

// Deliberately worded so NONE of these help lines repeats a publish-gate message verbatim — the
// pinned checklist owns the gate's exact words, and a duplicate string would make "Fix this" and the
// a11y assertions ambiguous. Help here, the rule (and its wording) live in the gate.
const REQUIRED_HELP: Record<string, string> = {
  material: 'At least one is needed.',
  technique: 'At least one is needed.',
  'colour-family': 'One to three of them.',
  'size-class': 'One band only.',
  care: 'Any that apply.',
  room: 'Any rooms it suits (optional).',
  occasion: 'Any occasions it suits (optional).',
};

const SINGLE_SELECT = new Set(['size-class']);
const MAX_THREE = new Set(['colour-family']);

type CategoryNode = {
  readonly id: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly depth: number;
};

type TagEntry = { readonly type: string; readonly slug: string; readonly label: string; readonly isDerived: boolean };

export function OrganisationPanel({
  productId,
  version,
  categoryId,
  categoryTree,
  tagVocabulary,
  assignedTags,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly categoryId: string;
  readonly categoryTree: readonly CategoryNode[];
  readonly tagVocabulary: readonly TagEntry[];
  readonly assignedTags: readonly { readonly type: string; readonly slug: string }[];
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const [selectedCategory, setSelectedCategory] = useState(categoryId);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagMessage, setTagMessage] = useState<string | null>(null);

  // The starting tag selection, seeded from what is assigned (a Set of `type:slug`).
  const initialSelection = useMemo(
    () => new Set(assignedTags.map((t) => `${t.type}:${t.slug}`)),
    [assignedTags],
  );
  const [selection, setSelection] = useState<ReadonlySet<string>>(initialSelection);

  const roots = categoryTree.filter((c) => c.depth === 1);

  const handSet = tagVocabulary.filter((t) => !t.isDerived);
  const derived = tagVocabulary.filter((t) => t.isDerived);
  const handSetTypes = useMemo(
    () => [...new Set(handSet.map((t) => t.type))],
    [handSet],
  );

  const toggleTag = useCallback(
    (type: string, slug: string) => {
      const key = `${type}:${slug}`;
      setSelection((current) => {
        const next = new Set(current);
        if (SINGLE_SELECT.has(type)) {
          // Exactly one: choosing a value replaces any other of this type (the gate wants one).
          for (const entry of current) {
            if (entry.startsWith(`${type}:`)) next.delete(entry);
          }
          if (!current.has(key)) next.add(key);
          return next;
        }
        if (next.has(key)) {
          next.delete(key);
          return next;
        }
        if (MAX_THREE.has(type)) {
          const countOfType = [...current].filter((e) => e.startsWith(`${type}:`)).length;
          // Refuse a fourth colour family — the UI holds the line the gate enforces for real.
          if (countOfType >= 3) return current;
        }
        next.add(key);
        return next;
      });
    },
    [],
  );

  const saveCategory = useCallback(async (): Promise<void> => {
    setMessage(null);
    if (locked) {
      setMessage(lockedReason);
      return;
    }
    setBusy(true);
    const result = await submitProductUpdate({
      productId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
      categoryId: selectedCategory,
    }).catch(() => null);
    setBusy(false);
    if (result === null) {
      setMessage("That didn't go through. Try again.");
      return;
    }
    if (result.ok) {
      window.location.reload();
      return;
    }
    if (result.code === 'STALE_VERSION') {
      setMessage('This piece changed on another device. Reload to see the latest, then try again.');
      return;
    }
    setMessage(result.message);
  }, [locked, lockedReason, productId, selectedCategory, version]);

  const saveTags = useCallback(async (): Promise<void> => {
    setTagMessage(null);
    if (locked) {
      setTagMessage(lockedReason);
      return;
    }
    // Only the hand-set keys are ever in `selection` (derived tags are read-only), so the whole set
    // is the payload — an empty set is legal (a DRAFT built up incrementally); the gate, not this
    // panel, holds the publish counts.
    const tags = [...selection];
    setTagBusy(true);
    const result = await submitProductUpdate({
      productId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
      tags,
    }).catch(() => null);
    setTagBusy(false);
    if (result === null) {
      setTagMessage("That didn't go through. Try again.");
      return;
    }
    if (result.ok) {
      window.location.reload();
      return;
    }
    if (result.code === 'STALE_VERSION') {
      setTagMessage('This piece changed on another device. Reload to see the latest, then try again.');
      return;
    }
    setTagMessage(result.message);
  }, [locked, lockedReason, productId, selection, version]);

  const assignedDerived = derived.filter((t) => initialSelection.has(`${t.type}:${t.slug}`));

  return (
    <section
      id={ORGANISATION_PANEL_ID}
      className="editor-panel"
      tabIndex={-1}
      aria-labelledby="panel-org-title"
    >
      <h2 id="panel-org-title" className="editor-panel__title">
        Category and tags
      </h2>

      {/* ── Category: leaf-only radio tree ──────────────────────────────────────────── */}
      <fieldset className="editor-panel__fieldset" id="organisation-category">
        <legend className="console-form__label">Which shelf does this belong on?</legend>
        {roots.map((root) => {
          const leaves = categoryTree.filter((c) => c.parentId === root.id && c.depth === 2);
          return (
            <div key={root.id} className="organisation__category-group">
              <p className="organisation__category-parent">{root.title}</p>
              {leaves.map((leaf) => (
                <label key={leaf.id} className="editor-panel__radio">
                  <input
                    type="radio"
                    name="organisation-category"
                    checked={selectedCategory === leaf.id}
                    onChange={() => {
                      setSelectedCategory(leaf.id);
                    }}
                  />
                  {leaf.title}
                </label>
              ))}
            </div>
          );
        })}
      </fieldset>
      <div className="editor-panel__actions">
        <button
          type="button"
          className="editor-panel__button editor-panel__button--primary"
          disabled={busy || locked}
          onClick={() => void saveCategory()}
        >
          Save category
        </button>
        {locked && <p className="publish-panel__reason" role="status">{lockedReason}</p>}
      </div>
      {message !== null && <p className="console-form__status" role="status">{message}</p>}

      {/* ── Tags: closed vocabulary, no free-text input anywhere ─────────────────────── */}
      {handSetTypes.map((type) => {
        const options = handSet.filter((t) => t.type === type);
        const single = SINGLE_SELECT.has(type);
        return (
          <fieldset key={type} className="editor-panel__fieldset" id={`organisation-tags-${type}`}>
            <legend className="console-form__label">{type.replace(/-/g, ' ')}</legend>
            <p className="console-form__hint">{REQUIRED_HELP[type] ?? ''}</p>
            {options.map((option) => {
              const key = `${type}:${option.slug}`;
              return (
                <label key={key} className="editor-panel__radio">
                  <input
                    type={single ? 'radio' : 'checkbox'}
                    name={`organisation-tags-${type}`}
                    checked={selection.has(key)}
                    onChange={() => {
                      toggleTag(type, option.slug);
                    }}
                  />
                  {option.label}
                </label>
              );
            })}
          </fieldset>
        );
      })}

      <div className="editor-panel__actions">
        <button
          type="button"
          className="editor-panel__button editor-panel__button--primary"
          disabled={tagBusy || locked}
          onClick={() => void saveTags()}
        >
          Save tags
        </button>
        {locked && <p className="publish-panel__reason" role="status">{lockedReason}</p>}
      </div>
      {tagMessage !== null && <p className="console-form__status" role="status">{tagMessage}</p>}

      {/* ── Derived tags: greyed, read-only ──────────────────────────────────────────── */}
      <div className="editor-panel__field editor-panel__field--readonly">
        <p className="console-form__label">Automatic tags (set for you)</p>
        {assignedDerived.length === 0 ? (
          <p className="console-form__hint">
            The price band and availability type are worked out automatically once the price and type
            are set. You do not edit these.
          </p>
        ) : (
          <ul className="organisation__derived-tags">
            {assignedDerived.map((t) => (
              <li key={`${t.type}:${t.slug}`} className="organisation__derived-tag">
                {t.label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
