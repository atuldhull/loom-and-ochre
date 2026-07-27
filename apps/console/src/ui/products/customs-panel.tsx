'use client';

import { useCallback, useState } from 'react';

import { CUSTOMS_PANEL_ID } from './gate-focus';
import { submitProductUpdate } from './product-update-transport';

/**
 * CustomsPanel (phase 35g §2.2) — the six customs fields (ADM-058), saved through the EXISTING
 * `product.update` (35c). Each field carries one honest line about why it exists; 35a made the
 * columns NULL-able so a DRAFT can exist before they are known, and the publish GATE is the enforcer
 * — this panel never blocks, it just records.
 *
 * The six: `hsCode`, `countryOfOrigin`, `materialsDeclaration`, `isHandmadeDeclaration`,
 * `netWeightGrams`, `customsValueUsdMinor` (minor units — money is a `bigint` in minor units and the
 * field name ends in `Minor`; the owner types US dollars, converted to minor here with integer math).
 *
 * The default variant's SHIPPING `weightGrams` and `dimensionsMm` (gate condition 8) save through
 * the SAME `product.update` (phase 35g.1 §B extended its schema + handler to patch the hidden
 * Default variant in the same transaction). These are SHIPPING facts, not availability — quantity,
 * capacity and lead time stay phase 36. Both must be positive to publish; blank leaves them alone.
 */

const COUNTRY_RE = /^[A-Za-z]{2}$/;

/** US dollars (up to two decimals) → a decimal string of minor units (cents). Integer-only. */
function dollarsToMinorString(input: string): string | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole = '0', frac = ''] = trimmed.split('.');
  return (BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0') || '0')).toString();
}

export function CustomsPanel({
  productId,
  version,
  initial,
  defaultVariant,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly initial: {
    readonly hsCode: string | null;
    readonly countryOfOrigin: string | null;
    readonly materialsDeclaration: string | null;
    readonly isHandmadeDeclaration: boolean | null;
    readonly netWeightGrams: number | null;
    readonly customsValueUsdMinor: string | null;
  };
  readonly defaultVariant: {
    readonly weightGrams: number;
    readonly dimensionsMm: { readonly w: number; readonly h: number; readonly d: number };
  } | null;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  const [hsCode, setHsCode] = useState(initial.hsCode ?? '');
  const [country, setCountry] = useState(initial.countryOfOrigin ?? '');
  const [materials, setMaterials] = useState(initial.materialsDeclaration ?? '');
  const [handmade, setHandmade] = useState<'YES' | 'NO' | null>(
    initial.isHandmadeDeclaration == null ? null : initial.isHandmadeDeclaration ? 'YES' : 'NO',
  );
  const [netWeight, setNetWeight] = useState(
    initial.netWeightGrams != null ? String(initial.netWeightGrams) : '',
  );
  const [customsUsd, setCustomsUsd] = useState(
    initial.customsValueUsdMinor === null
      ? ''
      : (BigInt(initial.customsValueUsdMinor) / 100n).toString() +
          '.' +
          (BigInt(initial.customsValueUsdMinor) % 100n).toString().padStart(2, '0'),
  );

  // The default variant's shipping weight and dimensions (mm). A seeded 0 reads as blank ("not
  // recorded"); the gate refuses <= 0 until they are real.
  const positive = (n: number | null | undefined): string => (n != null && n > 0 ? String(n) : '');
  const [weightG, setWeightG] = useState(positive(defaultVariant?.weightGrams));
  const [dimW, setDimW] = useState(positive(defaultVariant?.dimensionsMm.w));
  const [dimH, setDimH] = useState(positive(defaultVariant?.dimensionsMm.h));
  const [dimD, setDimD] = useState(positive(defaultVariant?.dimensionsMm.d));

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const save = useCallback(async (): Promise<void> => {
    setMessage(null);
    if (locked) {
      setMessage(lockedReason);
      return;
    }
    if (country.trim() !== '' && !COUNTRY_RE.test(country.trim())) {
      setMessage('The country of origin is a two-letter country code, like IN.');
      return;
    }
    let customsMinor: string | null = null;
    if (customsUsd.trim() !== '') {
      customsMinor = dollarsToMinorString(customsUsd);
      if (customsMinor === null) {
        setMessage('The customs value is US dollars, like 120 or 120.00.');
        return;
      }
    }

    // Shipping weight: a positive whole number of grams, or blank (leave alone).
    let variantWeight: number | null = null;
    if (weightG.trim() !== '') {
      variantWeight = /^\d+$/.test(weightG.trim()) ? Number.parseInt(weightG.trim(), 10) : Number.NaN;
      if (!Number.isInteger(variantWeight) || variantWeight <= 0) {
        setMessage('The shipping weight is a whole number of grams, like 1200.');
        return;
      }
    }
    // Dimensions: all three sides together, each a positive whole number of millimetres — or all
    // blank. A partial set (only width) is refused so a half-measured piece never reaches the gate.
    const dimsEntered = [dimW, dimH, dimD].map((v) => v.trim());
    let variantDims: { w: number; h: number; d: number } | null = null;
    if (dimsEntered.some((v) => v !== '')) {
      if (dimsEntered.some((v) => !/^\d+$/.test(v) || Number.parseInt(v, 10) <= 0)) {
        setMessage('The measurements are three whole numbers of millimetres — width, height and depth.');
        return;
      }
      variantDims = {
        w: Number.parseInt(dimsEntered[0]!, 10),
        h: Number.parseInt(dimsEntered[1]!, 10),
        d: Number.parseInt(dimsEntered[2]!, 10),
      };
    }

    const payload: Record<string, unknown> = {
      productId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
    };
    if (hsCode.trim() !== '') payload.hsCode = hsCode.trim();
    if (country.trim() !== '') payload.countryOfOrigin = country.trim().toUpperCase();
    if (materials.trim() !== '') payload.materialsDeclaration = materials.trim();
    if (handmade !== null) payload.isHandmadeDeclaration = handmade === 'YES';
    if (netWeight.trim() !== '') payload.netWeightGrams = Number.parseInt(netWeight, 10);
    if (customsMinor !== null) payload.customsValueUsdMinor = customsMinor;
    if (variantWeight !== null) payload.weightGrams = variantWeight;
    if (variantDims !== null) payload.dimensionsMm = variantDims;

    setBusy(true);
    const result = await submitProductUpdate(payload).catch(() => null);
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
  }, [country, customsUsd, dimD, dimH, dimW, handmade, hsCode, locked, lockedReason, materials, netWeight, productId, version, weightG]);

  return (
    <section id={CUSTOMS_PANEL_ID} className="editor-panel" tabIndex={-1} aria-labelledby="panel-customs-title">
      <h2 id="panel-customs-title" className="editor-panel__title">
        Customs and shipping
      </h2>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-hs">HS code</label>
        <input id="customs-hs" className="console-form__input" type="text" value={hsCode}
          onChange={(e) => { setHsCode(e.target.value); }} />
        <p className="console-form__hint">Customs will not clear the parcel without it.</p>
      </div>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-country">Country of origin</label>
        <input id="customs-country" className="console-form__input" type="text" value={country}
          maxLength={2} onChange={(e) => { setCountry(e.target.value); }} />
        <p className="console-form__hint">A two-letter country code, like IN. Every parcel that crosses a border needs one.</p>
      </div>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-materials">Materials declaration</label>
        <textarea id="customs-materials" className="console-form__textarea" value={materials}
          onChange={(e) => { setMaterials(e.target.value); }} />
        <p className="console-form__hint">Customs and buyers both need to know what it is made of.</p>
      </div>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">Is this handmade?</legend>
        <label className="editor-panel__radio">
          <input type="radio" name="customs-handmade" checked={handmade === 'YES'}
            onChange={() => { setHandmade('YES'); }} />
          Yes, it is handmade
        </label>
        <label className="editor-panel__radio">
          <input type="radio" name="customs-handmade" checked={handmade === 'NO'}
            onChange={() => { setHandmade('NO'); }} />
          No, it is not handmade
        </label>
        <p className="console-form__hint">Customs treats handmade goods differently.</p>
      </fieldset>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-net-weight">Net weight, in grams</label>
        <input id="customs-net-weight" className="console-form__input" type="number" min={1}
          inputMode="numeric" value={netWeight} onChange={(e) => { setNetWeight(e.target.value); }} />
        <p className="console-form__hint">Shipping and customs both need a real figure in grams.</p>
      </div>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-value">Customs value, in US dollars</label>
        <input id="customs-value" className="console-form__input" type="text" inputMode="decimal"
          value={customsUsd} onChange={(e) => { setCustomsUsd(e.target.value); }} />
        <p className="console-form__hint">Declare what this is worth in US dollars for the border.</p>
      </div>

      {/* The shipping weight/dimensions on the default variant — now editable (phase 35g.1 §B). */}
      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="customs-ship-weight">Shipping weight, in grams</label>
        <input id="customs-ship-weight" className="console-form__input" type="number" min={1}
          inputMode="numeric" value={weightG} onChange={(e) => { setWeightG(e.target.value); }} />
        <p className="console-form__hint">The whole piece, packed for the courier. A shipping quote needs it.</p>
      </div>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">Size, in millimetres</legend>
        <label className="editor-panel__inline-label" htmlFor="customs-dim-w">Width</label>
        <input id="customs-dim-w" className="console-form__input" type="number" min={1}
          inputMode="numeric" value={dimW} onChange={(e) => { setDimW(e.target.value); }} />
        <label className="editor-panel__inline-label" htmlFor="customs-dim-h">Height</label>
        <input id="customs-dim-h" className="console-form__input" type="number" min={1}
          inputMode="numeric" value={dimH} onChange={(e) => { setDimH(e.target.value); }} />
        <label className="editor-panel__inline-label" htmlFor="customs-dim-d">Depth</label>
        <input id="customs-dim-d" className="console-form__input" type="number" min={1}
          inputMode="numeric" value={dimD} onChange={(e) => { setDimD(e.target.value); }} />
        <p className="console-form__hint">All three together, or leave all blank. Its real measurements in millimetres.</p>
      </fieldset>

      <div className="editor-panel__actions">
        <button type="button" className="editor-panel__button editor-panel__button--primary"
          disabled={busy || locked} onClick={() => void save()}>
          Save customs and shipping
        </button>
        {locked && <p className="publish-panel__reason" role="status">{lockedReason}</p>}
      </div>

      {message !== null && <p className="console-form__status" role="status">{message}</p>}
    </section>
  );
}
