'use client';

import {
  beginAssertionCeremony,
  passkeysAreAvailable,
  type AssertionCeremonyOptions,
} from '@repo/adapter-webauthn/browser';
import { useCallback } from 'react';

import { postCeremony } from '../../app/ceremony-client';
import { PASSKEY_ASSERTION_BEGIN_PATH, PASSKEY_STEPUP_PATH } from '../../server/ceremony-paths';

/**
 * One fresh passkey step-up for a NAMED guarded class (phase 31d's loop, reused — NOT re-implemented).
 *
 * The price change (`PRICE`) and the slug change (`SETTINGS`) are `guarded` actions: the server gate
 * answers `STEP_UP_REQUIRED` until a FRESH assertion of exactly that class exists. This hook runs one
 * assertion — begun through the SAME `PASSKEY_ASSERTION_BEGIN_PATH` a sign-in uses, finished through
 * `admin.stepUp(actionClass)` — and returns whether it happened. It makes NO security decision (the
 * server does); a `PRICE` assertion cannot satisfy a `SETTINGS` gate and vice-versa, which is why the
 * class is named on the wire and written by the action, never inferred (SEC-231).
 *
 * Crucially for phase 33: a price step-up must be run AFTER `previewPriceChange` mints the token, so
 * the fresh `stepUpAt` is later than the token's `iat` — the caller sequences preview → step-up →
 * updatePrice, and the action refuses a step-up older than the preview it authorises.
 */
export type StepUpClass = 'PRICE' | 'SETTINGS' | 'DELETION';

export type StepUpOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'UNSUPPORTED' | 'CANCELLED' | 'FAILED' };

export function useStepUp(): (actionClass: StepUpClass) => Promise<StepUpOutcome> {
  return useCallback(async (actionClass: StepUpClass): Promise<StepUpOutcome> => {
    if (!passkeysAreAvailable()) return { ok: false, reason: 'UNSUPPORTED' };

    const begun = await postCeremony<AssertionCeremonyOptions>(PASSKEY_ASSERTION_BEGIN_PATH);
    if (!begun.ok) return { ok: false, reason: 'FAILED' };

    let assertion;
    try {
      assertion = await beginAssertionCeremony({ optionsJSON: begun.data });
    } catch (error: unknown) {
      // The browser throws `NotAllowedError` on both a cancel and a timeout — neither is alarming.
      const cancelled =
        typeof error === 'object' && error !== null && 'name' in error && error.name === 'NotAllowedError';
      return { ok: false, reason: cancelled ? 'CANCELLED' : 'FAILED' };
    }

    const finished = await postCeremony(PASSKEY_STEPUP_PATH, { actionClass, response: assertion });
    if (!finished.ok) return { ok: false, reason: 'FAILED' };

    return { ok: true };
  }, []);
}
