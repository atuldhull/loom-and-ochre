'use client';

import { isNotSuitableUnder3, UNDER_3_WARNING_LONG } from '@repo/core';
import { useCallback, useState } from 'react';

import { TOY_SAFETY_PANEL_ID } from './gate-focus';
import { submitProductUpdate } from './product-update-transport';

/**
 * ToySafetyPanel (phase 35g §2.3) — renders ONLY for a `toys` leaf. Upserts `ProductToySafety`
 * through the EXISTING `product.update` (35c); it writes no field itself.
 *
 * **Nothing here is defaulted, guessed or pre-ticked (canon child-safety path — no cleverness).**
 * Every control starts UNRECORDED, and unrecorded is a real, visible state that fails the gate —
 * that is correct behaviour, not a bug to smooth over. The initial DOM has NO radio checked and the
 * age empty.
 *
 * **`ageSuitabilityMonths` is the youngest age the toy is suitable FROM, in months** — `36` means
 * *from three years*, i.e. NOT suitable under three. The label says exactly that so it cannot be
 * read backwards; the value is never inverted.
 *
 * **Safety-plastic eyes on a toy under 36 months is refused** — by the publish gate AND by the DB
 * CHECK (35a). This panel says so BEFORE she saves (a client-side block), so the normal path never
 * reaches the DB refusal; if the server still refuses, the message is honest, never a 500.
 *
 * **OQ-15** is recorded here, not answered. The certification decision is a declaration Aarti makes
 * and stands behind — `product.update` stamps who decided and when. This panel does not resolve the
 * compliance question (OQ-15 stays open).
 *
 * The derived under-3 warning is a LIVE PREVIEW of what the customer will see (`isNotSuitableUnder3`,
 * 35b) — derived from the current values, never re-implemented and never un-tickable.
 */

type FillMaterial = 'POLYESTER_FILL' | 'WOOL_FILL' | 'COTTON_FILL' | 'NONE';
type EyeType = 'EMBROIDERED' | 'SAFETY_PLASTIC' | 'NONE';
type Decision = 'CERTIFIED' | 'NOT_CERTIFIED_INDIA_ONLY';
type Tri = 'YES' | 'NO' | null;

const FILL_OPTIONS: readonly { readonly value: FillMaterial; readonly label: string }[] = [
  { value: 'POLYESTER_FILL', label: 'Polyester fill' },
  { value: 'WOOL_FILL', label: 'Wool fill' },
  { value: 'COTTON_FILL', label: 'Cotton fill' },
  { value: 'NONE', label: 'No filling' },
];

const EYE_OPTIONS: readonly { readonly value: EyeType; readonly label: string }[] = [
  { value: 'EMBROIDERED', label: 'Embroidered (stitched)' },
  { value: 'SAFETY_PLASTIC', label: 'Safety-plastic' },
  { value: 'NONE', label: 'No eyes' },
];

export function ToySafetyPanel({
  productId,
  version,
  initial,
  locked,
  lockedReason,
}: {
  readonly productId: string;
  readonly version: number;
  readonly initial: {
    readonly ageSuitabilityMonths: number | null;
    readonly hasLoosePartsDeclaration: boolean | null;
    readonly fillMaterial: string | null;
    readonly eyeType: string | null;
    readonly notUnder3DeclinedReason: string | null;
    readonly certificationDecision: string | null;
    readonly certificateReference: string | null;
    readonly decisionReason: string | null;
  } | null;
  readonly locked: boolean;
  readonly lockedReason: string;
}) {
  // NB: `initial === null` means the ProductToySafety row is ABSENT. Every control still starts from
  // "not recorded"; a present row seeds the value the owner already chose (never a default).
  const [age, setAge] = useState<string>(
    initial?.ageSuitabilityMonths != null ? String(initial.ageSuitabilityMonths) : '',
  );
  const [looseParts, setLooseParts] = useState<Tri>(
    initial?.hasLoosePartsDeclaration == null ? null : initial.hasLoosePartsDeclaration ? 'YES' : 'NO',
  );
  const [fill, setFill] = useState<FillMaterial | null>((initial?.fillMaterial as FillMaterial) ?? null);
  const [eye, setEye] = useState<EyeType | null>((initial?.eyeType as EyeType) ?? null);
  const [declinedReason, setDeclinedReason] = useState(initial?.notUnder3DeclinedReason ?? '');
  const [decision, setDecision] = useState<Decision | null>(
    (initial?.certificationDecision as Decision) ?? null,
  );
  const [certRef, setCertRef] = useState(initial?.certificateReference ?? '');
  const [decisionReason, setDecisionReason] = useState(initial?.decisionReason ?? '');

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const ageNum = age.trim() === '' ? null : Number.parseInt(age, 10);
  // The refusal BEFORE she saves: safety-plastic eyes on a toy graded under three (35a CHECK + gate).
  const plasticUnderThree = eye === 'SAFETY_PLASTIC' && ageNum !== null && ageNum < 36;

  // The DERIVED customer preview (35b) — never re-implemented. The care tag is withdrawn from the
  // hand-set vocabulary (AMENDMENT-02), so `careTags` is empty here; age/loose-parts drive it.
  const previewNotUnder3 =
    ageNum !== null || looseParts !== null
      ? isNotSuitableUnder3(
          {
            ageSuitabilityMonths: ageNum,
            hasLoosePartsDeclaration: looseParts === 'YES',
          },
          [],
        )
      : false;

  const save = useCallback(async (): Promise<void> => {
    setMessage(null);
    if (locked) {
      setMessage(lockedReason);
      return;
    }
    if (plasticUnderThree) {
      setMessage(
        'Safety-plastic eyes are not allowed on a toy for a child under three — they are a small-parts ' +
          'hazard. Set the age to 36 months or more, or use embroidered eyes.',
      );
      return;
    }
    if (decision === 'CERTIFIED' && certRef.trim() === '') {
      setMessage('A certified toy needs a certificate reference you can stand behind.');
      return;
    }
    if (decision === 'NOT_CERTIFIED_INDIA_ONLY' && decisionReason.trim() === '') {
      setMessage('Say, in your own words, why this toy is sold in India only. This is a declaration you are making.');
      return;
    }

    // Only the fields she actually recorded are sent — an untouched control stays "not recorded".
    const payload: Record<string, unknown> = {
      productId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
    };
    if (age.trim() !== '') payload.ageSuitabilityMonths = ageNum;
    if (looseParts !== null) payload.hasLoosePartsDeclaration = looseParts === 'YES';
    if (fill !== null) payload.fillMaterial = fill;
    if (eye !== null) payload.eyeType = eye;
    if (declinedReason.trim() !== '') payload.notUnder3DeclinedReason = declinedReason.trim();
    if (decision !== null) {
      payload.certificationDecision = decision;
      if (decision === 'CERTIFIED') payload.certificateReference = certRef.trim();
      if (decision === 'NOT_CERTIFIED_INDIA_ONLY') payload.decisionReason = decisionReason.trim();
    }

    setBusy(true);
    const result = await submitProductUpdate(payload).catch(() => null);
    setBusy(false);
    if (result === null) {
      // A DB CHECK refusal (e.g. plastic eyes under three that slipped past the pre-check) lands
      // here as the generic denial — an honest message, never a 500 screen.
      setMessage('That safety record could not be saved. Check the age and eye type and try again.');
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
  }, [
    age,
    ageNum,
    certRef,
    decision,
    decisionReason,
    declinedReason,
    eye,
    fill,
    locked,
    lockedReason,
    looseParts,
    plasticUnderThree,
    productId,
    version,
  ]);

  return (
    <section
      id={TOY_SAFETY_PANEL_ID}
      className="editor-panel"
      tabIndex={-1}
      aria-labelledby="panel-toy-title"
    >
      <h2 id="panel-toy-title" className="editor-panel__title">
        Child-safety record
      </h2>
      <p className="editor-panel__note">
        Nothing here is filled in for you. Every answer is one you record deliberately — a blank answer
        keeps this piece a draft, which is exactly right for a toy.
      </p>

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="toy-age">
          The youngest age this toy is safe for, in months
        </label>
        <input
          id="toy-age"
          className="console-form__input"
          type="number"
          min={0}
          max={300}
          inputMode="numeric"
          value={age}
          onChange={(event) => {
            setAge(event.target.value);
          }}
        />
        <p className="console-form__hint">
          This is the age it is suitable FROM. 36 means from three years old — that is, not suitable
          under three. Leave it blank if you have not decided yet.
        </p>
      </div>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">Does this toy have loose or small parts?</legend>
        <label className="editor-panel__radio">
          <input
            type="radio"
            name="toy-loose-parts"
            checked={looseParts === 'YES'}
            onChange={() => {
              setLooseParts('YES');
            }}
          />
          Yes, it has loose or small parts
        </label>
        <label className="editor-panel__radio">
          <input
            type="radio"
            name="toy-loose-parts"
            checked={looseParts === 'NO'}
            onChange={() => {
              setLooseParts('NO');
            }}
          />
          No loose or small parts
        </label>
      </fieldset>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">What is this toy filled with?</legend>
        {FILL_OPTIONS.map((option) => (
          <label key={option.value} className="editor-panel__radio">
            <input
              type="radio"
              name="toy-fill"
              checked={fill === option.value}
              onChange={() => {
                setFill(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
      </fieldset>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">What kind of eyes does it have?</legend>
        {EYE_OPTIONS.map((option) => (
          <label key={option.value} className="editor-panel__radio">
            <input
              type="radio"
              name="toy-eye"
              checked={eye === option.value}
              onChange={() => {
                setEye(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
      </fieldset>

      {plasticUnderThree && (
        <p className="editor-panel__warning" role="alert">
          Safety-plastic eyes are not allowed on a toy for a child under three — they are a small-parts
          hazard. This will be refused until the age is 36 months or more, or the eyes are embroidered.
        </p>
      )}

      <div className="editor-panel__field">
        <label className="console-form__label" htmlFor="toy-declined-reason">
          If this toy is suitable under three, say why the under-three warning does not apply (optional)
        </label>
        <textarea
          id="toy-declined-reason"
          className="console-form__textarea"
          value={declinedReason}
          onChange={(event) => {
            setDeclinedReason(event.target.value);
          }}
        />
      </div>

      <fieldset className="editor-panel__fieldset">
        <legend className="console-form__label">Safety certification (your declaration — OQ-15)</legend>
        <p className="console-form__hint">
          This is a declaration you are making and stand behind, not a box to tick. It is recorded with
          your name and the time.
        </p>
        <label className="editor-panel__radio">
          <input
            type="radio"
            name="toy-cert"
            checked={decision === 'CERTIFIED'}
            onChange={() => {
              setDecision('CERTIFIED');
            }}
          />
          It is safety-certified
        </label>
        <label className="editor-panel__radio">
          <input
            type="radio"
            name="toy-cert"
            checked={decision === 'NOT_CERTIFIED_INDIA_ONLY'}
            onChange={() => {
              setDecision('NOT_CERTIFIED_INDIA_ONLY');
            }}
          />
          It is not certified and is sold in India only
        </label>
      </fieldset>

      {decision === 'CERTIFIED' && (
        <div className="editor-panel__field">
          <label className="console-form__label" htmlFor="toy-cert-ref">
            Certificate reference
          </label>
          <input
            id="toy-cert-ref"
            className="console-form__input"
            type="text"
            value={certRef}
            onChange={(event) => {
              setCertRef(event.target.value);
            }}
          />
        </div>
      )}
      {decision === 'NOT_CERTIFIED_INDIA_ONLY' && (
        <div className="editor-panel__field">
          <label className="console-form__label" htmlFor="toy-decision-reason">
            Why is it sold in India only?
          </label>
          <textarea
            id="toy-decision-reason"
            className="console-form__textarea"
            value={decisionReason}
            onChange={(event) => {
              setDecisionReason(event.target.value);
            }}
          />
        </div>
      )}

      <div className="editor-panel__preview" aria-live="polite">
        <p className="editor-panel__preview-label">What the customer will see:</p>
        {previewNotUnder3 ? (
          <p className="editor-panel__warning">{UNDER_3_WARNING_LONG}</p>
        ) : (
          <p className="editor-panel__note">No under-three warning, based on what you have recorded so far.</p>
        )}
      </div>

      <div className="editor-panel__actions">
        <button
          type="button"
          className="editor-panel__button editor-panel__button--primary"
          disabled={busy || locked}
          onClick={() => void save()}
        >
          Save the safety record
        </button>
        {locked && (
          <p className="publish-panel__reason" role="status">
            {lockedReason}
          </p>
        )}
      </div>

      {message !== null && (
        <p className="console-form__status" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
