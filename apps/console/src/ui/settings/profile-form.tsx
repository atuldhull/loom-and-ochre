'use client';

import type { ActionResult } from '@repo/core/actions';
import {
  PROFILE_SETTING_KEYS,
  POSTAL_ADDRESS_PARTS,
  goLiveSummary,
  type PostalAddressPart,
  type ProfileGroup,
  type ProfileKey,
} from '@repo/core/settings';
import { useCallback, useMemo, useRef } from 'react';

import { useConsoleForm, type ConsoleFormField } from '../console-form/console-form';
import { ConflictDialog } from '../console-form/conflict-dialog';
import { useStepUp } from '../products/use-step-up';

/**
 * ProfileForm — the Studio Profile editor (phase 34f §2.4). It COMPOSES 34d's `useConsoleForm`
 * hook + `ConflictDialog` (never a second form or a second conflict dialog): explicit Save, no
 * autosave, a required reason, the fresh `SETTINGS` passkey step-up, and the stale-version conflict
 * dialog. It renders its own fields because the profile needs a structured postal address, a
 * portrait preview, a go-live summary and clean per-field help — which the generic `<ConsoleForm>`
 * render loop does not draw.
 *
 * Mobile-first: one column, real `<label>`s (never placeholder-as-label), usable at 390 px — she
 * does this from her phone. Every field is marked `guarded` so its value is NEVER cached to
 * `sessionStorage` (SM-07/ADM-008: a `Setting` value is not brought back from a draft).
 */

/** The postal parts as the API expects them (assembled into ONE `studioPostalAddress` object). */
type PostalDraft = Readonly<Record<PostalAddressPart, string>>;

export type StudioProfileDraftView = {
  readonly brandName: string;
  readonly brandTagline: string;
  readonly legalEntityName: string;
  readonly businessAddress: string;
  readonly taxId: string;
  readonly artisanName: string;
  readonly studioTown: string;
  readonly artisanOneLine: string;
  readonly artisanYearsPractising: string;
  readonly artisanPortraitMediaId: string;
  readonly studioEmail: string;
  readonly whatsappNumber: string;
  readonly instagramHandle: string;
  readonly postal: PostalDraft;
  readonly version: number;
};

/** The current portrait, resolved server-side for display; null when none is set. */
export type PortraitView = {
  readonly src: string | null;
  readonly alt: string;
} | null;

/** What the action hands back — the nine values (for re-baselining) and the new aggregate version. */
type ProfileEntity = { readonly values: Record<string, unknown>; readonly version: number };

/**
 * The "simple" keys (a plain text/textarea input each), grouped as they render top-to-bottom:
 * Brand and Business (34g) ABOVE the maker's Identity (34f). The portrait (a media preview) and the
 * postal address (a structured fieldset) are NOT here — they render on their own, inside Identity.
 */
type SimpleKey = Exclude<ProfileKey, 'studioPostalAddress' | 'artisanPortraitMediaId'>;

const SIMPLE_KEYS_BY_GROUP: Readonly<Record<ProfileGroup, readonly SimpleKey[]>> = {
  Brand: ['brandName', 'brandTagline'],
  Business: ['legalEntityName', 'businessAddress', 'taxId'],
  Identity: [
    'artisanName',
    'studioTown',
    'artisanOneLine',
    'artisanYearsPractising',
    'studioEmail',
    'whatsappNumber',
    'instagramHandle',
  ],
};

/** Every simple key, in render order — the one list the field builder and the submit reshaper walk. */
const SIMPLE_KEYS: readonly SimpleKey[] = [
  ...SIMPLE_KEYS_BY_GROUP.Brand,
  ...SIMPLE_KEYS_BY_GROUP.Business,
  ...SIMPLE_KEYS_BY_GROUP.Identity,
];

/** The section headings, in order. Each names the group and introduces its fields. */
const GROUP_HEADINGS: Readonly<Record<ProfileGroup, { title: string; lede: string }>> = {
  Brand: {
    title: 'Brand',
    lede: 'Your shop’s name and tagline. The name shows in the header, in every page title and at the foot of every enquiry email.',
  },
  Business: {
    title: 'Business',
    lede: 'The registered details your legal pages need. These appear on your terms, privacy and product-safety pages.',
  },
  Identity: {
    title: 'About you',
    lede: 'Who you are on the site — your name, where you work, and how people reach you.',
  },
};

const POSTAL_PART_LABELS: Readonly<Record<PostalAddressPart, string>> = {
  streetAddress: 'Street',
  addressLocality: 'Town or city',
  addressRegion: 'State or region',
  postalCode: 'Postcode',
  addressCountry: 'Country',
};

const TEXTAREA_KEYS = new Set<ProfileKey>(['artisanOneLine', 'businessAddress']);
const POSTAL_FIELD_PREFIX = 'postal.';

const def = (key: ProfileKey) => {
  const found = PROFILE_SETTING_KEYS.find((entry) => entry.key === key);
  if (found === undefined) throw new Error(`unknown profile key ${key}`);
  return found;
};

export function ProfileForm({
  draft,
  portrait,
  locked = false,
  lockedReason,
}: {
  readonly draft: StudioProfileDraftView;
  readonly portrait: PortraitView;
  readonly locked?: boolean;
  readonly lockedReason?: string | undefined;
}) {
  const stepUp = useStepUp();

  // The initial values, captured once, so `submit` can tell a genuine clear ("" that WAS filled)
  // from an empty field that was always empty — and never send an empty REQUIRED value (which the
  // action would reject, blocking the save of every other field).
  const initial = useRef(draft);

  const fields = useMemo<ConsoleFormField[]>(() => {
    const simple = SIMPLE_KEYS.map((key): ConsoleFormField => {
      const entry = def(key);
      return {
        name: key,
        label: entry.label,
        kind: TEXTAREA_KEYS.has(key) ? 'textarea' : 'text',
        initialValue: draft[key],
        guarded: true, // a Setting value is never cached/restored (SM-07, ADM-008)
        hint: entry.help,
      };
    });
    const postal = POSTAL_ADDRESS_PARTS.map((part): ConsoleFormField => ({
      name: `${POSTAL_FIELD_PREFIX}${part}`,
      label: POSTAL_PART_LABELS[part],
      kind: 'text',
      initialValue: draft.postal[part],
      guarded: true,
    }));
    return [...simple, ...postal];
  }, [draft]);

  /** Reshape the flat form payload into the action's input, sending only keys worth writing. */
  const submit = useCallback(
    async (payload: Record<string, unknown>): Promise<ActionResult<ProfileEntity>> => {
      const str = (name: string): string => asText(payload[name]).trim();
      const body: Record<string, unknown> = {
        reason: payload.reason,
        expectedVersion: payload.expectedVersion,
        idempotencyKey: payload.idempotencyKey,
      };

      // The eight simple keys: send a non-empty value, or an empty one ONLY when it clears a value
      // that was there (an optional key). A required key is never sent empty.
      for (const key of SIMPLE_KEYS) {
        const value = str(key);
        const wasSet = initial.current[key].trim() !== '';
        const required = def(key).requiredForGoLive;
        if (value !== '' || (!required && wasSet)) body[key] = value;
      }
      // The portrait pointer (set/cleared elsewhere; the field carries a uuid or "").
      {
        const value = str('artisanPortraitMediaId');
        const wasSet = initial.current.artisanPortraitMediaId.trim() !== '';
        if (value !== '' || wasSet) body.artisanPortraitMediaId = value;
      }
      // The postal address: assemble the five parts into ONE object. Send it when any part is
      // filled, or when it clears an address that was there (postal is required, so only a genuine
      // clear-of-a-previously-set-address sends an empty one).
      const postal: Record<string, string> = {};
      let anyPostal = false;
      for (const part of POSTAL_ADDRESS_PARTS) {
        const value = str(`${POSTAL_FIELD_PREFIX}${part}`);
        postal[part] = value;
        if (value !== '') anyPostal = true;
      }
      const postalWasSet = Object.values(initial.current.postal).some((v) => v.trim() !== '');
      if (anyPostal) body.studioPostalAddress = postal;
      else if (postalWasSet) body.studioPostalAddress = null;

      let result = await postProfile(body);
      // The action is guarded: the gate answers STEP_UP_REQUIRED until a FRESH `SETTINGS` assertion
      // exists. Run one, then retry the SAME payload (same idempotency key) — try→step-up→retry, the
      // security page's loop reused. A `PRICE` step-up cannot satisfy this; the class is on the wire.
      if (!result.ok && result.code === 'STEP_UP_REQUIRED') {
        const outcome = await stepUp('SETTINGS');
        if (outcome.ok) result = await postProfile(body);
      }
      return result;
    },
    [stepUp],
  );

  const form = useConsoleForm<ProfileEntity>({
    formId: 'studio-profile',
    fields,
    expectedVersion: draft.version,
    submit,
    reasonRequired: true,
    locked,
    // Only pass a reason when there is one — `exactOptionalPropertyTypes` forbids explicit undefined.
    ...(lockedReason !== undefined ? { lockedReason } : {}),
    versionOf: (entity) => entity.version,
    readEntityField: (entity, name) => readEntityField(entity.values, name),
  });

  // The go-live summary, recomputed live from what is currently in the fields (help, never a
  // blocker — a partial profile still saves).
  const summary = useMemo(() => {
    const anyPostal = POSTAL_ADDRESS_PARTS.some(
      (part) => (form.values[`${POSTAL_FIELD_PREFIX}${part}`] ?? '').trim() !== '',
    );
    return goLiveSummary({
      brandName: form.values.brandName,
      legalEntityName: form.values.legalEntityName,
      businessAddress: form.values.businessAddress,
      artisanName: form.values.artisanName,
      studioTown: form.values.studioTown,
      artisanOneLine: form.values.artisanOneLine,
      studioEmail: form.values.studioEmail,
      studioPostalAddress: anyPostal ? { filled: true } : null,
    });
  }, [form.values]);

  const conflictFields = PROFILE_SETTING_KEYS.map((entry) => ({
    name: entry.key,
    label: entry.label,
  }));

  /** One simple text/textarea field, label + go-live marker + help. Shared by all three sections. */
  const simpleField = (key: SimpleKey) => {
    const entry = def(key);
    const inputId = `studio-profile-${key}`;
    return (
      <div key={key} className="console-form__field">
        <label className="console-form__label" htmlFor={inputId}>
          {entry.label}
          {entry.requiredForGoLive && (
            <span className="console-profile__required"> · needed before go-live</span>
          )}
        </label>
        {TEXTAREA_KEYS.has(key) ? (
          <textarea
            id={inputId}
            className="console-form__textarea"
            value={form.values[key] ?? ''}
            onChange={(event) => {
              form.setField(key, event.target.value);
            }}
          />
        ) : (
          <input
            id={inputId}
            type="text"
            inputMode={key === 'artisanYearsPractising' ? 'numeric' : undefined}
            className="console-form__input"
            value={form.values[key] ?? ''}
            onChange={(event) => {
              form.setField(key, event.target.value);
            }}
          />
        )}
        <p className="console-form__hint">{entry.help}</p>
      </div>
    );
  };

  return (
    <div className="console-profile">
      <p
        className={`console-profile__golive${summary.ready ? ' console-profile__golive--ready' : ''}`}
        role="status"
      >
        {summary.sentence}
      </p>

      <form
        className="console-form"
        aria-label="Studio profile"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        {form.restored && (
          <div className="console-form__restored" role="status">
            <p className="console-form__restored-note">I brought back what you had typed.</p>
            <button
              type="button"
              className="console-form__button console-form__button--quiet"
              onClick={form.discard}
            >
              Discard
            </button>
          </div>
        )}

        <div className="console-form__fields">
          {/* Brand (34g) — the shop name is the first thing an owner looks for, so it is on top. */}
          <fieldset className="console-profile__group">
            <legend className="console-profile__group-title">{GROUP_HEADINGS.Brand.title}</legend>
            <p className="console-form__hint">{GROUP_HEADINGS.Brand.lede}</p>
            {SIMPLE_KEYS_BY_GROUP.Brand.map((key) => simpleField(key))}
          </fieldset>

          {/* Business (34g) — the legally-binding details the terms/privacy/GPSR pages carry. */}
          <fieldset className="console-profile__group">
            <legend className="console-profile__group-title">{GROUP_HEADINGS.Business.title}</legend>
            <p className="console-form__hint">{GROUP_HEADINGS.Business.lede}</p>
            {SIMPLE_KEYS_BY_GROUP.Business.map((key) => simpleField(key))}
          </fieldset>

          {/* About you (34f) — the maker's identity, portrait and postal address. */}
          <fieldset className="console-profile__group">
            <legend className="console-profile__group-title">{GROUP_HEADINGS.Identity.title}</legend>
            <p className="console-form__hint">{GROUP_HEADINGS.Identity.lede}</p>
            {SIMPLE_KEYS_BY_GROUP.Identity.map((key) => simpleField(key))}

            {/* The portrait: the current photograph and its alt text. Re-uploading reuses 35e's
                signed path, which is product-scoped on disk (see the report); today she can keep or
                remove the current portrait, and the pointer is edited through the one write path. */}
            <div className="console-form__field">
              <span className="console-form__label">{def('artisanPortraitMediaId').label}</span>
              {portrait !== null && portrait.src !== null ? (
                // A Cloudinary URL, not a bundled asset — `next/image` here would need loader config
                // this one preview does not warrant; it is sized and has real alt text.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  className="console-profile__portrait"
                  src={portrait.src}
                  alt={portrait.alt}
                  width={160}
                  height={200}
                />
              ) : (
                <p className="console-form__hint">No portrait set.</p>
              )}
              <p className="console-form__hint">{def('artisanPortraitMediaId').help}</p>
              {(form.values.artisanPortraitMediaId ?? '') !== '' && (
                <button
                  type="button"
                  className="console-form__button console-form__button--quiet"
                  onClick={() => {
                    form.setField('artisanPortraitMediaId', '');
                  }}
                >
                  Remove portrait
                </button>
              )}
            </div>

            {/* The postal address — structured, matching how the contact and policy pages render it. */}
            <fieldset className="console-profile__postal">
              <legend className="console-form__label">
                {def('studioPostalAddress').label}
                <span className="console-profile__required"> · needed before go-live</span>
              </legend>
              <p className="console-form__hint">{def('studioPostalAddress').help}</p>
              {POSTAL_ADDRESS_PARTS.map((part) => {
                const name = `${POSTAL_FIELD_PREFIX}${part}`;
                const inputId = `studio-profile-${name}`;
                return (
                  <div key={part} className="console-form__field">
                    <label className="console-form__label" htmlFor={inputId}>
                      {POSTAL_PART_LABELS[part]}
                    </label>
                    <input
                      id={inputId}
                      type="text"
                      className="console-form__input"
                      value={form.values[name] ?? ''}
                      onChange={(event) => {
                        form.setField(name, event.target.value);
                      }}
                    />
                  </div>
                );
              })}
            </fieldset>
          </fieldset>

          <div className="console-form__field">
            <label className="console-form__label" htmlFor="studio-profile-reason">
              Why are you making this change?
            </label>
            <textarea
              id="studio-profile-reason"
              className="console-form__textarea"
              value={form.reason}
              onChange={(event) => {
                form.setReason(event.target.value);
              }}
            />
          </div>
        </div>

        <div className="console-form__actions">
          <button
            type="button"
            className="console-form__button console-form__button--primary"
            disabled={form.cannotSave}
            onClick={() => {
              void form.save();
            }}
          >
            Save
          </button>
          {form.disabledReason !== null && (
            <p className="console-form__disabled" role="status">
              {form.disabledReason}
            </p>
          )}
        </div>

        {form.status.kind === 'saved' && (
          <p className="console-form__ok" role="status">
            Saved.
          </p>
        )}
        {form.status.kind === 'error' && (
          <p className="console-form__err" role="alert">
            {form.status.message}
          </p>
        )}

        {form.conflict !== null && (
          <ConflictDialog
            conflict={form.conflict}
            fields={conflictFields}
            disabled={form.cannotSave}
            disabledReason={form.disabledReason}
            onKeepMine={form.keepMine}
            onKeepNewer={form.keepNewer}
            onCancel={form.cancelConflict}
          />
        )}
      </form>
    </div>
  );
}

/** POST the reshaped envelope to the thin route; a 404 is the opaque denial (SEC-236). */
async function postProfile(body: Record<string, unknown>): Promise<ActionResult<ProfileEntity>> {
  let response: Response;
  try {
    response = await fetch('/api/admin/studio-profile', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, code: 'NETWORK', message: "That didn't go through. Try again." } as unknown as ActionResult<ProfileEntity>;
  }
  if (response.status === 404) {
    return { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (payload === null) return { ok: false, code: 'NOT_PERMITTED', message: "You can't do that." };
  return payload as ActionResult<ProfileEntity>;
}

/** A value as displayable text — only primitives stringify; anything else (an object) is empty. */
function asText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/** Pull one flat form field's fresh value off the action's returned entity, for re-baselining. */
function readEntityField(values: Record<string, unknown>, name: string): string | undefined {
  if (name.startsWith(POSTAL_FIELD_PREFIX)) {
    const part = name.slice(POSTAL_FIELD_PREFIX.length);
    const postal = values.studioPostalAddress;
    if (postal === null || postal === undefined || typeof postal !== 'object') return '';
    return asText((postal as Record<string, unknown>)[part]);
  }
  return asText(values[name]);
}
