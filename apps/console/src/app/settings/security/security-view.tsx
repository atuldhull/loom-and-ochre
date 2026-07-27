'use client';

import {
  beginAssertionCeremony,
  passkeysAreAvailable,
  type AssertionCeremonyOptions,
} from '@repo/adapter-webauthn/browser';
import { isWellFormedRecoveryCode } from '@repo/core/authz';
import { useCallback, useState } from 'react';

import { postCeremony, type CeremonyResult } from '../../ceremony-client';
import {
  DOWNLOAD_CODES_LABEL,
  GENERATE_NEW_CODES_LABEL,
  LAST_PASSKEY_COPY,
  PASSKEY_UNSUPPORTED_COPY,
  PRINT_CODES_LABEL,
  RECOVERY_CODES_MISSING_COPY,
  RECOVERY_CODES_ONCE_COPY,
  REVOKE_PASSKEY_LABEL,
  SAVED_CODES_LABEL,
  SECURITY_ADDED_LABEL,
  SECURITY_CODES_HEADING,
  SECURITY_FIRST_SEEN_LABEL,
  SECURITY_LAST_SEEN_LABEL,
  SECURITY_LAST_USED_LABEL,
  SECURITY_NEVER_USED_COPY,
  SECURITY_PASSKEYS_HEADING,
  SECURITY_SESSIONS_HEADING,
  SECURITY_THIS_DEVICE_COPY,
  SECURITY_TITLE,
  SECURITY_UNKNOWN_CITY_COPY,
  SIGN_OUT_EVERYWHERE_LABEL,
  SIGN_OUT_THIS_DEVICE_LABEL,
  STEP_UP_FAILED_COPY,
  STEP_UP_PROMPT_COPY,
  TENTH_CODE_LABEL,
  TENTH_CODE_MISMATCH_COPY,
  recoveryCodesFilename,
} from '../../console-copy';
import {
  CREDENTIAL_REVOKE_PATH,
  PASSKEY_ASSERTION_BEGIN_PATH,
  PASSKEY_STEPUP_PATH,
  RECOVERY_ACKNOWLEDGE_PATH,
  RECOVERY_GENERATE_PATH,
  SESSION_REVOKE_ALL_PATH,
  SESSION_REVOKE_PATH,
} from '../../../server/ceremony-paths';

/**
 * `/settings/security` — §25.9, as a screen (phase 31d §2.4).
 *
 * **NOTHING HERE IS A CHECK.** The last-passkey refusal, the ownership of a session id and the
 * `CREDENTIAL` step-up are all server-side, on every call, from the database; this file draws
 * three lists and reports what the server said. The `Revoke` button beside the last passkey is
 * still rendered and still pressable, and the server still refuses it — because AC-4 asks for
 * exactly that, and because a UI that hid the button would teach nobody anything about the rule.
 *
 * **THE STEP-UP LOOP (`SEC-ADM-17`, `SEC-231`).** `Generate new recovery codes` and `Revoke` are
 * declared `guarded: 'CREDENTIAL'`, so the gate answers `STEP_UP_REQUIRED` until a FRESH
 * `admin.stepUp('CREDENTIAL')`. This page therefore tries the action, and only if the gate asks
 * does it run one assertion and try again — never the other way round, because an assertion
 * demanded before the server has said it wants one is a thumbprint spent on nothing. A `PRICE`
 * step-up cannot satisfy these, and one 15:01 old cannot either; both facts live in the gate.
 *
 * **It must work on a phone at 360 px**, because the stolen thing may be the laptop. One column,
 * one decision at a time, no modal, no drag, real labels, and paste is never blocked.
 */

export type PasskeyRow = {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
};

export type SessionRow = {
  readonly id: string;
  readonly userAgent: string;
  readonly ip: string;
  readonly city: string | null;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly isCurrent: boolean;
};

export type SecurityViewProps = {
  readonly brandName: string;
  readonly passkeys: readonly PasskeyRow[];
  readonly sessions: readonly SessionRow[];
  readonly consoleRootPath: string;
};

/** The gate's own word for "tap your passkey". It is a code, not a message. */
const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

export function SecurityView({
  brandName,
  passkeys,
  sessions,
  consoleRootPath,
}: SecurityViewProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [tenthCode, setTenthCode] = useState('');

  /**
   * One `CREDENTIAL` assertion, run only because the gate asked for one. It returns `false` when
   * the ceremony did not happen, and the caller then leaves the original refusal standing.
   */
  const stepUp = useCallback(async (): Promise<boolean> => {
    if (!passkeysAreAvailable()) {
      setMessage(PASSKEY_UNSUPPORTED_COPY);
      return false;
    }
    setMessage(STEP_UP_PROMPT_COPY);

    const begun = await postCeremony<AssertionCeremonyOptions>(PASSKEY_ASSERTION_BEGIN_PATH);
    if (!begun.ok) {
      setMessage(STEP_UP_FAILED_COPY);
      return false;
    }

    let assertion;
    try {
      assertion = await beginAssertionCeremony({ optionsJSON: begun.data });
    } catch {
      setMessage(STEP_UP_FAILED_COPY);
      return false;
    }

    // Exactly ONE class. A fresh `PRICE` assertion must not authorise a credential change, which
    // is why the class is named here and written by the action rather than inferred anywhere.
    const finished = await postCeremony(PASSKEY_STEPUP_PATH, {
      actionClass: 'CREDENTIAL',
      response: assertion,
    });
    if (!finished.ok) {
      setMessage(STEP_UP_FAILED_COPY);
      return false;
    }

    setMessage(null);
    return true;
  }, []);

  /** Try the action; if the gate asks for a step-up, do one and try exactly once more. */
  const withStepUp = useCallback(
    async <T,>(run: () => Promise<CeremonyResult<T>>): Promise<CeremonyResult<T>> => {
      const first = await run();
      if (first.ok || first.code !== STEP_UP_REQUIRED) return first;
      if (!(await stepUp())) return first;
      return run();
    },
    [stepUp],
  );

  const revokePasskey = useCallback(
    async (credentialId: string) => {
      setBusy(true);
      setMessage(null);
      const result = await withStepUp(() => postCeremony(CREDENTIAL_REVOKE_PATH, { credentialId }));
      setBusy(false);

      if (!result.ok) {
        // AC-02.4's exact sentence, which the SERVER decided; everything else is the honest
        // generic line for a refusal this screen cannot explain.
        setMessage(result.code === 'LAST_PASSKEY' ? LAST_PASSKEY_COPY : STEP_UP_FAILED_COPY);
        return;
      }
      // The list is a fact about the database. Re-read it rather than move a local copy.
      window.location.reload();
    },
    [withStepUp],
  );

  const signOutDevice = useCallback(async (sessionId: string) => {
    setBusy(true);
    setMessage(null);
    const result = await postCeremony(SESSION_REVOKE_PATH, { sessionId });
    setBusy(false);
    if (!result.ok && result.code !== 'SESSION_GONE') {
      setMessage(STEP_UP_FAILED_COPY);
      return;
    }
    window.location.reload();
  }, []);

  const signOutEverywhere = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    await postCeremony(SESSION_REVOKE_ALL_PATH);
    // Her own session is revoked too, deliberately — so the only honest next screen is the door.
    window.location.assign(consoleRootPath);
  }, [consoleRootPath]);

  const generateCodes = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    const result = await withStepUp(() =>
      postCeremony<{ codes: string[] }>(RECOVERY_GENERATE_PATH),
    );
    setBusy(false);

    if (!result.ok) {
      setMessage(STEP_UP_FAILED_COPY);
      return;
    }
    setCodes(result.data.codes);
    setTenthCode('');
  }, [withStepUp]);

  const acknowledge = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    const result = await postCeremony(RECOVERY_ACKNOWLEDGE_PATH, { code: tenthCode });
    setBusy(false);

    if (!result.ok) {
      setMessage(
        result.code === 'NO_RECOVERY_CODES'
          ? RECOVERY_CODES_MISSING_COPY
          : TENTH_CODE_MISMATCH_COPY,
      );
      return;
    }
    setCodes(null);
    setTenthCode('');
  }, [tenthCode]);

  const download = useCallback(() => {
    if (codes === null) return;
    const url = URL.createObjectURL(new Blob([`${codes.join('\n')}\n`], { type: 'text/plain' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = recoveryCodesFilename(brandName, new Date());
    anchor.click();
    URL.revokeObjectURL(url);
  }, [brandName, codes]);

  return (
    <main className="security">
      <h1>{SECURITY_TITLE}</h1>

      <section aria-labelledby="security-passkeys">
        <h2 id="security-passkeys">{SECURITY_PASSKEYS_HEADING}</h2>
        <ul className="security__list">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="security__row">
              <p className="security__name">{passkey.label}</p>
              <p className="security__meta">
                {SECURITY_ADDED_LABEL}: {formatInstant(passkey.createdAt)}
              </p>
              <p className="security__meta">
                {SECURITY_LAST_USED_LABEL}:{' '}
                {passkey.lastUsedAt === null
                  ? SECURITY_NEVER_USED_COPY
                  : formatInstant(passkey.lastUsedAt)}
              </p>
              <button
                type="button"
                className="security__button"
                disabled={busy}
                onClick={() => void revokePasskey(passkey.id)}
              >
                {REVOKE_PASSKEY_LABEL}
                <span className="security__sr-only"> {passkey.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="security-sessions">
        <h2 id="security-sessions">{SECURITY_SESSIONS_HEADING}</h2>
        <ul className="security__list">
          {sessions.map((row) => (
            <li key={row.id} className="security__row">
              <p className="security__name">
                {row.userAgent}
                {row.isCurrent ? ` · ${SECURITY_THIS_DEVICE_COPY}` : ''}
              </p>
              <p className="security__meta">
                {row.ip} · {row.city ?? SECURITY_UNKNOWN_CITY_COPY}
              </p>
              <p className="security__meta">
                {SECURITY_FIRST_SEEN_LABEL}: {formatInstant(row.firstSeenAt)}
              </p>
              <p className="security__meta">
                {SECURITY_LAST_SEEN_LABEL}: {formatInstant(row.lastSeenAt)}
              </p>
              <button
                type="button"
                className="security__button"
                disabled={busy}
                onClick={() => void signOutDevice(row.id)}
              >
                {SIGN_OUT_THIS_DEVICE_LABEL}
                <span className="security__sr-only"> — {row.userAgent}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="security__button"
          disabled={busy}
          onClick={() => void signOutEverywhere()}
        >
          {SIGN_OUT_EVERYWHERE_LABEL}
        </button>
      </section>

      <section aria-labelledby="security-codes">
        <h2 id="security-codes">{SECURITY_CODES_HEADING}</h2>
        {codes === null ? (
          <button
            type="button"
            className="security__button"
            disabled={busy}
            onClick={() => void generateCodes()}
          >
            {GENERATE_NEW_CODES_LABEL}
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
            <button type="button" className="security__button" onClick={download}>
              {DOWNLOAD_CODES_LABEL}
            </button>
            <button
              type="button"
              className="security__button"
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
                /* WCAG 3.3.8: paste is NEVER blocked. There is no `onPaste` here, ever. */
                autoComplete="one-time-code"
                spellCheck={false}
                value={tenthCode}
                onChange={(event) => {
                  setTenthCode(event.target.value);
                }}
              />
            </p>
            <button
              type="button"
              className="security__button"
              disabled={busy || !isWellFormedRecoveryCode(tenthCode)}
              onClick={() => void acknowledge()}
            >
              {SAVED_CODES_LABEL}
            </button>
          </>
        )}
      </section>

      <p aria-live="polite" className="security__status">
        {message ?? ''}
      </p>
    </main>
  );
}

/**
 * An ISO instant, in the reader's own locale. The server sends ISO strings rather than formatted
 * ones so that "last seen" is legible to the person holding the phone, not to the server's zone.
 */
function formatInstant(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
