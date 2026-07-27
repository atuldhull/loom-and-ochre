'use client';

import {
  beginRegistrationCeremony,
  passkeysAreAvailable,
  type RegistrationCeremonyOptions,
} from '@repo/adapter-webauthn/browser';
import { isWellFormedRecoveryCode } from '@repo/core/authz';
import { useCallback, useState } from 'react';

import { isCeremonyCancellation, postCeremony } from '../ceremony-client';
import {
  ADD_FIRST_PASSKEY_LABEL,
  ADD_IT_ANYWAY_LABEL,
  ADD_SECOND_PASSKEY_LABEL,
  DEVICE_NAME_HINT,
  DEVICE_NAME_LABEL,
  DOWNLOAD_CODES_LABEL,
  FINISH_SETUP_LABEL,
  PRINT_CODES_LABEL,
  RECOVERY_CODES_HEADING,
  RECOVERY_CODES_MISSING_COPY,
  RECOVERY_CODES_ONCE_COPY,
  SAME_AUTHENTICATOR_COPY,
  SAVED_CODES_LABEL,
  SETUP_CANCELLED_COPY,
  SETUP_REGISTRATION_FAILED_COPY,
  SETUP_TITLE,
  SETUP_WAITING_COPY,
  SETUP_WHY_COPY,
  SHOW_RECOVERY_CODES_LABEL,
  TENTH_CODE_LABEL,
  TENTH_CODE_MISMATCH_COPY,
  PASSKEY_UNSUPPORTED_COPY,
  recoveryCodesFilename,
} from '../console-copy';
import {
  PASSKEY_REGISTRATION_BEGIN_PATH,
  PASSKEY_REGISTRATION_FINISH_PATH,
  RECOVERY_ACKNOWLEDGE_PATH,
  RECOVERY_GENERATE_PATH,
} from '../../server/ceremony-paths';

/**
 * `/setup` (`PAGE-ADM-02`) — the wall, as a screen (phase 31c §2.4).
 *
 * **THE WALL IS NOT HERE.** It is `assertAdminAction`'s `SETUP_INCOMPLETE`, refused server-side
 * on every mutation whether or not this file exists (`SEC-226`, CVE-2025-29927). This is the
 * screen that lets her take it down — nothing more.
 *
 * **It must work on an Android phone at 360 px, alone, on a Tuesday** (§2.4). So: one column,
 * one decision at a time, no modal, no drag, real labels, and **paste is never blocked** on the
 * tenth-code field (WCAG 3.3.8 — she is copying from a `.txt` she just downloaded).
 *
 * After each successful enrolment the page RELOADS rather than moving a client-side counter.
 * The number of passkeys she has is a fact about the database, and a screen that keeps its own
 * copy of it is a screen that can be wrong about whether the wall is down.
 */

export type SetupViewProps = {
  readonly brandName: string;
  /** Live (unrevoked) `AdminCredential` rows. `SEC-217` wants two. */
  readonly passkeyCount: number;
  readonly deviceLabels: readonly string[];
  readonly consoleRootPath: string;
};

type Busy = 'none' | 'passkey' | 'codes' | 'acknowledge';

export function SetupView({
  brandName,
  passkeyCount,
  deviceLabels,
  consoleRootPath,
}: SetupViewProps) {
  const [busy, setBusy] = useState<Busy>('none');
  const [deviceName, setDeviceName] = useState('');
  const [passkeyMessage, setPasskeyMessage] = useState<string | null>(null);
  const [sameDeviceWarning, setSameDeviceWarning] = useState(false);

  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [tenthCode, setTenthCode] = useState('');
  const [codesMessage, setCodesMessage] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const secondPasskey = passkeyCount >= 1;

  const enrol = useCallback(
    async (allowDuplicateAuthenticator: boolean) => {
      setBusy('passkey');
      setPasskeyMessage(null);
      if (!allowDuplicateAuthenticator) setSameDeviceWarning(false);

      if (!passkeysAreAvailable()) {
        setBusy('none');
        setPasskeyMessage(PASSKEY_UNSUPPORTED_COPY);
        return;
      }

      const begun = await postCeremony<RegistrationCeremonyOptions>(
        PASSKEY_REGISTRATION_BEGIN_PATH,
      );
      if (!begun.ok) {
        setBusy('none');
        if (begun.code === 'SESSION_GONE') {
          window.location.reload();
          return;
        }
        setPasskeyMessage(SETUP_REGISTRATION_FAILED_COPY);
        return;
      }

      let attestation;
      try {
        attestation = await beginRegistrationCeremony({ optionsJSON: begun.data });
      } catch (error: unknown) {
        setBusy('none');
        setPasskeyMessage(
          isCeremonyCancellation(error) ? SETUP_CANCELLED_COPY : SETUP_REGISTRATION_FAILED_COPY,
        );
        return;
      }

      const finished = await postCeremony(PASSKEY_REGISTRATION_FINISH_PATH, {
        response: attestation,
        deviceLabel: deviceName.trim() === '' ? null : deviceName.trim(),
        allowDuplicateAuthenticator,
      });
      setBusy('none');

      if (!finished.ok) {
        if (finished.code === 'SESSION_GONE') {
          window.location.reload();
          return;
        }
        if (finished.code === 'DUPLICATE_AUTHENTICATOR') {
          // `PAGE-ADM-02`: the warning is inline and the way past it is an explicit second press.
          // Nothing was saved — the challenge was burned, so `Add it anyway` runs a whole fresh
          // ceremony rather than replaying the one that was refused.
          setSameDeviceWarning(true);
          return;
        }
        setPasskeyMessage(SETUP_REGISTRATION_FAILED_COPY);
        return;
      }

      // The count she needs is a fact about the database. Re-read it rather than guess it.
      window.location.reload();
    },
    [deviceName],
  );

  const showCodes = useCallback(async () => {
    setBusy('codes');
    setCodesMessage(null);
    const result = await postCeremony<{ codes: string[] }>(RECOVERY_GENERATE_PATH);
    setBusy('none');

    if (!result.ok) {
      if (result.code === 'SESSION_GONE') {
        window.location.reload();
        return;
      }
      setCodesMessage(RECOVERY_CODES_MISSING_COPY);
      return;
    }
    setCodes(result.data.codes);
    setAcknowledged(false);
  }, []);

  const acknowledge = useCallback(async () => {
    setBusy('acknowledge');
    setCodesMessage(null);
    const result = await postCeremony(RECOVERY_ACKNOWLEDGE_PATH, { code: tenthCode });
    setBusy('none');

    if (!result.ok) {
      if (result.code === 'SESSION_GONE') {
        window.location.reload();
        return;
      }
      // A typo enables nothing and reveals nothing — not how close it was, not which row it
      // compared against. `Finish setup` simply does not appear.
      setCodesMessage(
        result.code === 'NO_RECOVERY_CODES'
          ? RECOVERY_CODES_MISSING_COPY
          : TENTH_CODE_MISMATCH_COPY,
      );
      return;
    }
    setAcknowledged(true);
  }, [tenthCode]);

  const download = useCallback(() => {
    if (codes === null) return;
    const text = `${codes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = recoveryCodesFilename(brandName, new Date());
    anchor.click();
    URL.revokeObjectURL(url);
  }, [brandName, codes]);

  return (
    <main className="setup">
      <h1>{SETUP_TITLE}</h1>
      {SETUP_WHY_COPY.map((line) => (
        <p key={line}>{line}</p>
      ))}

      <section aria-labelledby="setup-passkeys">
        <h2 id="setup-passkeys">
          {secondPasskey ? 'Your second passkey' : 'Your first passkey'} ({passkeyCount} of 2)
        </h2>
        {deviceLabels.length > 0 && (
          <ul className="setup__devices">
            {deviceLabels.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        )}

        <p>
          <label className="setup__label" htmlFor="device-name">
            {DEVICE_NAME_LABEL}
          </label>
          <input
            id="device-name"
            name="deviceName"
            type="text"
            className="setup__input"
            autoComplete="off"
            aria-describedby="device-name-hint"
            value={deviceName}
            onChange={(event) => {
              setDeviceName(event.target.value);
            }}
          />
        </p>
        <p id="device-name-hint" className="setup__hint">
          {DEVICE_NAME_HINT}
        </p>

        <button
          type="button"
          className="setup__button"
          disabled={busy !== 'none'}
          onClick={() => void enrol(false)}
        >
          {secondPasskey ? ADD_SECOND_PASSKEY_LABEL : ADD_FIRST_PASSKEY_LABEL}
        </button>

        <p aria-live="polite" className="setup__status">
          {busy === 'passkey' ? SETUP_WAITING_COPY : (passkeyMessage ?? '')}
        </p>

        {sameDeviceWarning && (
          <div className="setup__warning">
            <p>{SAME_AUTHENTICATOR_COPY}</p>
            <button
              type="button"
              className="setup__button"
              disabled={busy !== 'none'}
              onClick={() => void enrol(true)}
            >
              {ADD_IT_ANYWAY_LABEL}
            </button>
          </div>
        )}
      </section>

      {passkeyCount >= 2 && (
        <section aria-labelledby="setup-codes">
          <h2 id="setup-codes">{RECOVERY_CODES_HEADING}</h2>

          {codes === null ? (
            <button
              type="button"
              className="setup__button"
              disabled={busy !== 'none'}
              onClick={() => void showCodes()}
            >
              {SHOW_RECOVERY_CODES_LABEL}
            </button>
          ) : (
            <>
              <p>{RECOVERY_CODES_ONCE_COPY}</p>
              <ol className="setup__codes">
                {codes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ol>
              <button type="button" className="setup__button" onClick={download}>
                {DOWNLOAD_CODES_LABEL}
              </button>
              <button
                type="button"
                className="setup__button"
                onClick={() => {
                  window.print();
                }}
              >
                {PRINT_CODES_LABEL}
              </button>

              <p>
                <label className="setup__label" htmlFor="tenth-code">
                  {TENTH_CODE_LABEL}
                </label>
                <input
                  id="tenth-code"
                  name="tenthCode"
                  type="text"
                  className="setup__input"
                  /* WCAG 3.3.8: paste is NEVER blocked — she is copying from the .txt she just
                     downloaded. There is no `onPaste` handler here, and there must never be. */
                  autoComplete="one-time-code"
                  inputMode="text"
                  spellCheck={false}
                  value={tenthCode}
                  onChange={(event) => {
                    setTenthCode(event.target.value);
                  }}
                />
              </p>
              <button
                type="button"
                className="setup__button"
                /* Disabled until what she typed could BE a code. Whether it is the RIGHT one is
                   decided server-side, constant-time, against that row's hash — the browser is
                   never told which code is correct, so it cannot decide this. */
                disabled={busy !== 'none' || !isWellFormedRecoveryCode(tenthCode)}
                onClick={() => void acknowledge()}
              >
                {SAVED_CODES_LABEL}
              </button>
            </>
          )}

          <p aria-live="polite" className="setup__status">
            {codesMessage ?? ''}
          </p>
        </section>
      )}

      {acknowledged && (
        <p>
          <a className="setup__button setup__button--link" href={consoleRootPath}>
            {FINISH_SETUP_LABEL}
          </a>
        </p>
      )}
    </main>
  );
}
