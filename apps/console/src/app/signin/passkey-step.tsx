'use client';

import {
  beginAssertionCeremony,
  passkeysAreAvailable,
  type AssertionCeremonyOptions,
} from '@repo/adapter-webauthn/browser';
import { useCallback, useEffect, useRef, useState } from 'react';

import { postCeremony } from '../ceremony-client';
import {
  PASSKEY_BUTTON_LABEL,
  PASSKEY_CLONED_COPY,
  PASSKEY_FAILED_COPY,
  PASSKEY_NONE_REGISTERED_COPY,
  PASSKEY_OFFLINE_COPY,
  PASSKEY_RETRY_LABEL,
  PASSKEY_TIMEOUT_MS,
  PASSKEY_UNSUPPORTED_COPY,
  PASSKEY_WAITING_COPY,
  passkeyRateLimitedCopy,
} from '../console-copy';
import {
  PASSKEY_ASSERTION_BEGIN_PATH,
  PASSKEY_ASSERTION_FINISH_PATH,
} from '../../server/ceremony-paths';

/**
 * `PAGE-ADM-01` step 3 — **`Use your passkey`** (phase 31c §2.3).
 *
 * **Auto-invoked once on load; the button is the retry**, exactly as the PRD's components table
 * says. She should not have to press anything on the happy path: Google has just handed her
 * back, her phone is in her hand, and the fingerprint prompt should already be up.
 *
 * **This component decides nothing.** It cannot: `factors.passkey` moves in the database, in
 * `admin.assertPasskey`, behind `assertAdminAction`. Everything here is copy and a spinner.
 *
 * **The `Lost your passkey?` footer link and the recovery panel are 31d's** (§2.3) — the copy
 * line that mentions a recovery code stays, because it is a state message and it is true.
 */
export function PasskeyStep({ landingPath }: { landingPath: string }) {
  const [status, setStatus] = useState<'idle' | 'waiting' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  /** So the auto-invocation happens ONCE, even under React's development double-effect. */
  const started = useRef(false);

  const assert = useCallback(async () => {
    setStatus('waiting');
    setMessage(null);

    // The two answers the platform can give before the server is involved at all.
    if (!passkeysAreAvailable()) {
      setStatus('error');
      setMessage(PASSKEY_UNSUPPORTED_COPY);
      return;
    }
    if (!navigator.onLine) {
      setStatus('error');
      setMessage(PASSKEY_OFFLINE_COPY);
      return;
    }

    const begun = await postCeremony<AssertionCeremonyOptions>(PASSKEY_ASSERTION_BEGIN_PATH);
    if (!begun.ok) {
      if (begun.code === 'SESSION_GONE') {
        window.location.reload();
        return;
      }
      setStatus('error');
      setMessage(messageFor(begun.code, begun.retryAt));
      return;
    }

    let assertion;
    try {
      // The options the SERVER minted, carried through untouched. The challenge inside them is
      // a copy; the authoritative one is on the `Session` row and is single-use.
      assertion = await beginAssertionCeremony({ optionsJSON: begun.data });
    } catch {
      // A cancellation and a failed ceremony get the SAME line here, on purpose: PRD §5.2.1's
      // table has one message for the passkey step, and it is already the right thing to say to
      // someone who pressed "cancel" — try again, or use another passkey.
      setStatus('error');
      setMessage(PASSKEY_FAILED_COPY);
      return;
    }

    const finished = await postCeremony(PASSKEY_ASSERTION_FINISH_PATH, { response: assertion });
    if (!finished.ok) {
      if (finished.code === 'SESSION_GONE') {
        window.location.reload();
        return;
      }
      setStatus('error');
      setMessage(messageFor(finished.code, finished.retryAt));
      return;
    }

    // The token rotated in the same transaction as the factor, and the new cookie came back on
    // that response. A full navigation, not a client-side route: the server decides where she
    // belongs next (`/setup` while setup is unfinished — ADM-021).
    window.location.assign(landingPath);
  }, [landingPath]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void assert();
  }, [assert]);

  // PRD §5.2.1, Loading: 60 s, then a `Try again` button. The ceremony's own timeout is the same
  // number, so this is a belt for the case where the browser never resolves the promise at all.
  useEffect(() => {
    if (status !== 'waiting') return undefined;
    const timer = window.setTimeout(() => {
      setStatus('error');
      setMessage(PASSKEY_FAILED_COPY);
    }, PASSKEY_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [status]);

  return (
    <div className="signin__passkey">
      {/* One live region for every state, so a screen reader hears the change without the
          focus moving out from under her. */}
      <p aria-live="polite" className="signin__status">
        {status === 'waiting' ? PASSKEY_WAITING_COPY : (message ?? '')}
      </p>
      <button type="button" className="signin__button" onClick={() => void assert()}>
        {status === 'idle' ? PASSKEY_BUTTON_LABEL : PASSKEY_RETRY_LABEL}
      </button>
    </div>
  );
}

/** The PRD's states table, as a lookup. Anything unrecognised is the honest generic failure. */
function messageFor(code: string, retryAt: Date | null): string {
  if (code === 'NO_PASSKEY_REGISTERED') return PASSKEY_NONE_REGISTERED_COPY;
  if (code === 'CLONED_AUTHENTICATOR') return PASSKEY_CLONED_COPY;
  if (code === 'ASSERTION_RATE_LIMITED' && retryAt !== null) return passkeyRateLimitedCopy(retryAt);
  return PASSKEY_FAILED_COPY;
}
