'use client';

import { isWellFormedRecoveryCode } from '@repo/core/authz';
import { useCallback, useState } from 'react';

import { postCeremony } from '../ceremony-client';
import {
  LOST_PASSKEY_LINK_LABEL,
  RECOVERY_CODE_LABEL,
  RECOVERY_CODE_REJECTED_COPY,
  REGISTER_NEW_PASSKEY_LABEL,
  passkeyRateLimitedCopy,
} from '../console-copy';
import { RECOVERY_REDEEM_PATH } from '../../server/ceremony-paths';

/**
 * `PAGE-ADM-01` section 4 — **`Lost your passkey?`** (phase 31d §2.3; `SEC-218`, `SEC-ADM-06`).
 *
 * **RECOVERY IS NOT A BACKDOOR AND THIS COMPONENT IS NOT WHERE THAT IS DECIDED.** The code is
 * compared server-side, constant-time, against the live rows of the `AdminUser` the SESSION names
 * — so the panel only ever appears after Google has succeeded, and typing a code into a browser
 * that carries no admin session accomplishes precisely nothing.
 *
 * On success the owner is on a fresh `{google: true, passkey: false}` session — every other one
 * for her account is revoked — and is sent straight to `/setup`, which is the passkey-registration
 * ceremony 31c already built and the only thing that session can do.
 *
 * **Paste is never blocked** (WCAG 3.3.8): she is reading from a sheet of paper or a `.txt`, and
 * the only thing a paste block would achieve is a typo.
 */
export function RecoveryPanel({ registrationPath }: { registrationPath: string }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const redeem = useCallback(async () => {
    setBusy(true);
    setMessage(null);

    const result = await postCeremony(RECOVERY_REDEEM_PATH, { code });
    setBusy(false);

    if (!result.ok) {
      if (result.code === 'SESSION_GONE') {
        window.location.reload();
        return;
      }
      // Two answers and no more. A wrong code, a used code and a code from a previous generation
      // are ONE message — it says nothing about how close the attempt was.
      setMessage(
        result.code === 'RECOVERY_RATE_LIMITED' && result.retryAt !== null
          ? passkeyRateLimitedCopy(result.retryAt)
          : RECOVERY_CODE_REJECTED_COPY,
      );
      return;
    }

    // The new cookie came back on that response. A full navigation, not a client route: the
    // server decides what this session may do next, and the answer is "enrol a passkey".
    window.location.assign(registrationPath);
  }, [code, registrationPath]);

  if (!open) {
    return (
      <p className="signin__footer">
        <button
          type="button"
          className="signin__link"
          onClick={() => {
            setOpen(true);
          }}
        >
          {LOST_PASSKEY_LINK_LABEL}
        </button>
      </p>
    );
  }

  return (
    <div className="signin__recovery">
      <p>
        <label className="setup__label" htmlFor="recovery-code">
          {RECOVERY_CODE_LABEL}
        </label>
        <input
          id="recovery-code"
          name="recoveryCode"
          type="text"
          className="setup__input"
          /* No `onPaste` handler here, and there must never be one (WCAG 3.3.8). */
          autoComplete="one-time-code"
          spellCheck={false}
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
      </p>
      <button
        type="button"
        className="signin__button"
        /* Disabled until what she typed could BE a code. Whether it is a LIVE one is decided
           server-side, constant-time — the browser is never told, so it cannot decide this. */
        disabled={busy || !isWellFormedRecoveryCode(code)}
        onClick={() => void redeem()}
      >
        {REGISTER_NEW_PASSKEY_LABEL}
      </button>
      <p aria-live="polite" className="signin__status">
        {message ?? ''}
      </p>
    </div>
  );
}
