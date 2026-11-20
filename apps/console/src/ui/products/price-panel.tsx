'use client';

import { useCallback, useEffect, useState } from 'react';

import { PRICE_PANEL_ID } from './gate-focus';
import {
  PRICE_PATH,
  postPricePreview,
  postProductAction,
  type PricePreview,
} from './product-controls-transport';
import { useStepUp } from './use-step-up';

/**
 * PricePanel (phase 35g §2.4) — the ONE price path, and NOTHING else.
 *
 * It calls `product.previewPriceChange` (33b) then `product.updatePrice` (33c) and re-implements
 * none of phase 33: the guard, the delta-in-words, the typed re-confirmation, the fresh passkey
 * step-up, the reason and the owner alert are all the server's — this panel RENDERS them.
 *
 * **PRICE NEVER AUTOSAVES (SM-07).** The rupee input lives in React state and NOTHING writes it but
 * an explicit `Set price` → `Confirm`. There is no `blur`, `beforeunload`, `visibilitychange` or
 * route-change save; the only network call before `Confirm` is the READ-ONLY preview (which writes
 * no row). A dirty, unconfirmed price WARNS on `beforeunload` — it never saves. `priceMinor <= 0` is
 * refused by the server, and surfaced here.
 *
 * The order is deliberate: preview mints the intent token, THEN the fresh `PRICE` step-up happens
 * (so `stepUpAt > token.iat`), THEN `updatePrice` runs — the action refuses a step-up older than the
 * preview it authorises.
 *
 * **First price:** a piece with no INR price yet sets its FIRST one through this SAME flow — phase
 * 35g.1 §C extended `product.updatePrice` (and its preview) to INSERT the first row when none
 * exists, with no prior price to swing against (no re-type), but the full passkey step-up + reason +
 * owner alert + audit row unchanged. The panel already drives preview → confirm; nothing here writes
 * a price by any other path.
 */

/** The currencies a price panel can edit: INR (the mandatory base price) and USD (the US storefront). */
export type PanelCurrency = 'INR' | 'USD';

const CURRENCY_WORDS: Record<PanelCurrency, { noun: string; example: string }> = {
  INR: { noun: 'rupee', example: '8400 or 8400.00' },
  USD: { noun: 'US dollar', example: '480 or 480.00' },
};

/** Major units (up to two decimals) → a decimal string of minor units. Integer-only, no float. */
function rupeesToMinorString(input: string): string | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole = '0', frac = ''] = trimmed.split('.');
  const paise = frac.padEnd(2, '0');
  return (BigInt(whole) * 100n + BigInt(paise === '' ? '0' : paise)).toString();
}

/** Indian digit grouping (…,##,##,###) on a plain digit string — no `Number`, no float. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, -3);
  const tail = digits.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** A minor-unit string → a display price. Display only; money math stays in the domain. */
function formatInrMinor(minor: string, currency: PanelCurrency = 'INR'): string {
  const n = BigInt(minor);
  if (currency === 'USD') {
    const dollars = (n / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `$${dollars}.${(n % 100n).toString().padStart(2, '0')}`;
  }
  const rupees = (n / 100n).toString();
  const paise = (n % 100n).toString().padStart(2, '0');
  return `₹${groupIndian(rupees)}.${paise}`;
}

type Confirming = {
  readonly newPriceMinor: string;
  readonly preview: Extract<PricePreview, { ok: true }>;
};

type UpdatePriceEntity = { readonly priceMinor: string; readonly version: number };

export function PricePanel({
  variantId,
  currentPriceMinor,
  locked,
  lockedReason,
  currency = 'INR',
  panelId = PRICE_PANEL_ID,
  title = 'Price',
}: {
  readonly currency?: PanelCurrency;
  /** DOM id of the section — the INR panel keeps PRICE_PANEL_ID (the publish gate focuses it). */
  readonly panelId?: string;
  readonly title?: string;
  readonly variantId: string | null;
  /** The live INR price in minor units, or `null` when the piece has no rupee price yet. */
  readonly currentPriceMinor: string | null;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const stepUp = useStepUp();
  const [offline, setOffline] = useState(false);
  const [draft, setDraft] = useState('');
  const [reason, setReason] = useState('');
  const [retype, setRetype] = useState('');
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [savedPrice, setSavedPrice] = useState<string | null>(currentPriceMinor);

  useEffect(() => {
    const sync = (): void => {
      setOffline(!navigator.onLine);
    };
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  // SM-07: a dirty, unconfirmed price WARNS before leaving — it is never saved on the way out.
  const dirty = draft.trim() !== '' && confirming === null;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty]);

  const cannotAct = offline || locked || busy || variantId === null;

  const startChange = useCallback(async (): Promise<void> => {
    setMessage(null);
    const minor = rupeesToMinorString(draft);
    if (minor === null) {
      setMessage(`Type the price in ${CURRENCY_WORDS[currency].noun}s, like ${CURRENCY_WORDS[currency].example}.`);
      return;
    }
    if (variantId === null) return;
    setBusy(true);
    const result = await postPricePreview({ variantId, currency, newPriceMinor: minor }).catch(
      () => null,
    );
    setBusy(false);
    if (result === null) {
      setMessage("That didn't go through. Try again.");
      return;
    }
    if (!result.ok) {
      setMessage(
        result.code === 'RATE_LIMITED'
          ? "You're going quite fast — give it a moment and try again."
          : 'You cannot change the price right now.',
      );
      return;
    }
    if (!result.data.ok) {
      // PRICE_NOT_POSITIVE / PRICE_UNCHANGED / CURRENCY_UNPRICED — the server's own honest words.
      setMessage(result.data.message);
      return;
    }
    setRetype('');
    setReason('');
    setConfirming({ newPriceMinor: minor, preview: result.data });
  }, [currency, draft, variantId]);

  const confirmChange = useCallback(async (): Promise<void> => {
    if (confirming === null || variantId === null) return;
    setMessage(null);

    if (reason.trim().length < 3) {
      setMessage('Tell me why, in a few words, before you change the price.');
      return;
    }
    if (confirming.preview.verdict.requiresRetype) {
      const retyped = rupeesToMinorString(retype);
      if (retyped !== confirming.newPriceMinor) {
        setMessage('The amount you re-typed does not match the new price — type the exact new price.');
        return;
      }
    }

    setBusy(true);
    // Preview minted the token; NOW take a fresh PRICE step-up (so stepUpAt > token.iat).
    const stepped = await stepUp('PRICE');
    if (!stepped.ok) {
      setBusy(false);
      setMessage(
        stepped.reason === 'UNSUPPORTED'
          ? 'This device cannot prompt for your passkey. Use the device your passkey is on.'
          : stepped.reason === 'CANCELLED'
            ? 'You cancelled. Nothing was saved.'
            : 'That passkey step did not work. Try again.',
      );
      return;
    }

    const payload = {
      variantId,
      currency,
      newPriceMinor: confirming.newPriceMinor,
      retypedPriceMinor: confirming.newPriceMinor,
      reason: reason.trim(),
      intentToken: confirming.preview.intentToken,
      expectedVersion: confirming.preview.version,
      idempotencyKey: crypto.randomUUID(),
    };
    const result = await postProductAction<UpdatePriceEntity>(PRICE_PATH, payload).catch(() => null);
    setBusy(false);

    if (result === null) {
      setMessage("That didn't go through. Try again.");
      return;
    }
    if (result.ok) {
      setSavedPrice(result.entity.priceMinor);
      setConfirming(null);
      setDraft('');
      setReason('');
      setRetype('');
      setMessage('Price set.');
      return;
    }
    // Every refusal is the server's own word — the confirmation must be started again from current.
    // (`PRICE_CONFIRMATION_INVALID`, `PRICE_RETYPE_MISMATCH`, `STEP_UP_REQUIRED`, `STALE_VERSION`…)
    setConfirming(null);
    setMessage(result.message);
  }, [confirming, currency, reason, retype, stepUp, variantId]);

  if (variantId === null) {
    return (
      <section id={panelId} className="editor-panel" tabIndex={-1} aria-labelledby={`${panelId}-title`}>
        <h2 id={`${panelId}-title`} className="editor-panel__title">
          {title}
        </h2>
        <p className="editor-panel__note">This piece has no purchasable variant yet, so it has no price.</p>
      </section>
    );
  }

  return (
    <section id={panelId} className="editor-panel" tabIndex={-1} aria-labelledby={`${panelId}-title`}>
      <h2 id={`${panelId}-title`} className="editor-panel__title">
        {title}
      </h2>

      <p className="editor-panel__note">
        {savedPrice === null
          ? `No ${CURRENCY_WORDS[currency].noun} price is set yet.`
          : `The ${CURRENCY_WORDS[currency].noun} price on the site right now is ${formatInrMinor(savedPrice, currency)}.`}
      </p>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor={`${panelId}-input`}>
          New {CURRENCY_WORDS[currency].noun} price ({currency})
        </label>
        <input
          id={`${panelId}-input`}
          className="console-form__input"
          inputMode="decimal"
          type="text"
          value={draft}
          disabled={cannotAct || confirming !== null}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
        <p className="console-form__hint">
          Nothing is saved until you press Set price and confirm. Typing here changes nothing on the site.
        </p>
      </div>

      {confirming === null ? (
        <div className="editor-panel__actions">
          <button
            type="button"
            className="editor-panel__button editor-panel__button--primary"
            disabled={cannotAct || draft.trim() === ''}
            onClick={() => void startChange()}
          >
            Set price
          </button>
          {(offline || locked) && (
            <p className="publish-panel__reason" role="status">
              {offline ? 'You are offline, so nothing can be saved right now.' : lockedReason}
            </p>
          )}
        </div>
      ) : (
        <div className="price-panel__confirm">
          <p className="price-panel__delta" role="status">
            {confirming.preview.verdict.deltaSentence}
          </p>
          {confirming.preview.verdict.hint !== null && (
            <p className="price-panel__hint">{confirming.preview.verdict.hint}</p>
          )}

          {confirming.preview.verdict.requiresRetype && (
            <div className="editor-panel__field">
              <label className="console-form__label" htmlFor={`${panelId}-retype`}>
                This is a big change. Re-type the exact new {CURRENCY_WORDS[currency].noun} price to confirm.
              </label>
              <input
                id={`${panelId}-retype`}
                className="console-form__input"
                inputMode="decimal"
                type="text"
                value={retype}
                onChange={(event) => {
                  setRetype(event.target.value);
                }}
              />
            </div>
          )}

          <div className="editor-panel__field">
            <label className="console-form__label" htmlFor={`${panelId}-reason`}>
              Why are you changing the price?
            </label>
            <textarea
              id={`${panelId}-reason`}
              className="console-form__textarea"
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
              }}
            />
          </div>

          <div className="editor-panel__actions">
            <button
              type="button"
              className="editor-panel__button editor-panel__button--primary"
              disabled={busy}
              onClick={() => void confirmChange()}
            >
              Confirm with your passkey
            </button>
            <button
              type="button"
              className="editor-panel__button editor-panel__button--quiet"
              disabled={busy}
              onClick={() => {
                setConfirming(null);
                setMessage(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {message !== null && (
        <p className="console-form__status" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
