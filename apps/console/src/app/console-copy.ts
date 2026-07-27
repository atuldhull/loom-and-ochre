/**
 * THE EXACT COPY (phase 31c §2.3, §2.4; PRD §5.2.1's states table and §5.2.2's button table).
 *
 * Every string below is quoted verbatim from the PRD. They live in one module so that the pages,
 * the client components and the specs all read the SAME bytes — a label that drifts from the PRD
 * in one place and not another is how "exact button labels" quietly stops being true.
 *
 * The voice is the studio's own: first person, plain, honest. No "an error occurred", no
 * exclamation marks, no reassurance she did not ask for.
 */

/* ---- `/signin`, the passkey step (PAGE-ADM-01) ----------------------------------------------- */

export const PASSKEY_BUTTON_LABEL = 'Use your passkey';
export const PASSKEY_RETRY_LABEL = 'Try again';
export const PASSKEY_WAITING_COPY = 'Waiting for your passkey…';

/** 60 s, then the button. PRD §5.2.1, Loading state. */
export const PASSKEY_TIMEOUT_MS = 60_000;

export const PASSKEY_FAILED_COPY = 'That passkey did not work. Try again, or use another passkey.';
export const PASSKEY_NONE_REGISTERED_COPY =
  'This account has no passkey yet. Use a recovery code to register one.';
export const PASSKEY_UNSUPPORTED_COPY =
  'This browser cannot use passkeys. Open the Console in Chrome or Safari on a device you trust.';
export const PASSKEY_OFFLINE_COPY =
  'You are offline. The Console needs a connection to sign you in.';

/**
 * "Too many attempts. Try again after 14:20." The time is the end of the fixed rate-limit window
 * and is rendered in the browser's own locale — a 24-hour clock she cannot read is not honest.
 */
export function passkeyRateLimitedCopy(retryAt: Date): string {
  const time = retryAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `Too many attempts. Try again after ${time}.`;
}

/**
 * A cloned authenticator. This is not in PRD §5.2.1's table because the PRD does not anticipate
 * it; the copy follows the same rules as the rest — say what happened, say what to do.
 */
export const PASSKEY_CLONED_COPY =
  'That passkey answered with a counter we have seen before, so I have signed this session out. ' +
  'Use your other passkey, and treat the first one as lost.';

/* ---- `/setup` (PAGE-ADM-02) ------------------------------------------------------------------ */

export const SETUP_TITLE = 'Secure your Console';

/** §5.2.2 section 1, verbatim — three sentences, plain. */
export const SETUP_WHY_COPY = [
  'You will sign in with your Google account and a passkey.',
  'A passkey is the fingerprint or face unlock on your phone, or a small key you keep at home.',
  'You need two, so that losing one is not a crisis.',
];

export const ADD_FIRST_PASSKEY_LABEL = 'Add this device as a passkey';
export const ADD_SECOND_PASSKEY_LABEL = 'Add a second passkey';
export const SHOW_RECOVERY_CODES_LABEL = 'Show my recovery codes';
export const DOWNLOAD_CODES_LABEL = 'Download the codes';
export const PRINT_CODES_LABEL = 'Print the codes';
export const SAVED_CODES_LABEL = 'I have saved these codes';
export const FINISH_SETUP_LABEL = 'Finish setup';
export const ADD_IT_ANYWAY_LABEL = 'Add it anyway';

export const DEVICE_NAME_LABEL = 'Device name';
export const DEVICE_NAME_HINT = 'For example: My phone, or The key in the kitchen drawer.';

export const SETUP_WAITING_COPY = 'Waiting for your device…';
export const SETUP_CANCELLED_COPY =
  'You cancelled. Nothing was saved. Try again when you are ready.';
export const SETUP_REGISTRATION_FAILED_COPY =
  'That device could not be registered. Try another device, or try again.';
export const SAME_AUTHENTICATOR_COPY =
  'Use a different device. If both passkeys live on the same phone and the phone is lost, you have lost both.';

export const RECOVERY_CODES_HEADING = 'Your ten recovery codes';
export const RECOVERY_CODES_ONCE_COPY =
  'These are shown once. Write them down or keep the file somewhere safe — I cannot show them to you again.';
export const TENTH_CODE_LABEL = 'Type the tenth code to confirm you have saved them';
export const TENTH_CODE_MISMATCH_COPY = 'That is not the tenth code. Check the list and try again.';
export const RECOVERY_CODES_MISSING_COPY =
  'There are no codes to confirm yet. Press “Show my recovery codes” first.';

/* ---- `/signin`, the recovery panel (PAGE-ADM-01, §5.2.1 components table) --------------------- */

/** The quiet footer link. §5.2.1 section 4, verbatim. */
export const LOST_PASSKEY_LINK_LABEL = 'Lost your passkey?';
/** The panel's field label and its button, both verbatim from the components table. */
export const RECOVERY_CODE_LABEL = 'Recovery code';
export const REGISTER_NEW_PASSKEY_LABEL = 'Register a new passkey';

/**
 * A code that matched nothing. **The PRD prints no line for this state** — §5.2.1's table stops
 * at "no passkey registered" — so this one is written to the same rules as the rest: say what
 * happened, say what to do, reveal nothing about how close the attempt was. Reported as a copy
 * addition rather than smuggled in.
 */
export const RECOVERY_CODE_REJECTED_COPY = 'That code did not work. Check the list and try again.';

/* ---- The two Console banners (PAGE-ADM-01 components table, AC-02.3) -------------------------- */

/**
 * `SEC-ADM-06`'s banner, verbatim, with the instant filled in: **"You signed in with a recovery
 * code. Prices, deletions, refunds and settings are locked until 14 Jul, 09:12."**
 */
export function recoveryCooldownBannerCopy(until: Date, timeZone?: string): string {
  return `You signed in with a recovery code. Prices, deletions, refunds and settings are locked until ${formatCooldownInstant(until, timeZone)}.`;
}

/** The server-side denial line, when the gate answers `RECOVERY_COOLDOWN` with an `until`. */
export function recoveryCooldownDenialCopy(until: Date, timeZone?: string): string {
  return `Locked until ${formatCooldownInstant(until, timeZone)} because a recovery code was used.`;
}

/** AC-02.3, verbatim. It blocks nothing — she still has one passkey. */
export const ONE_PASSKEY_LEFT_COPY = 'You have one passkey left. Add another.';

/**
 * **"14 Jul, 09:12"** — the PRD's own format, and the only place it is written down.
 *
 * `en-GB` gives "14 Jul" and a 24-hour clock without a comma of its own, so the parts are joined
 * by hand rather than trusting a locale's punctuation. The zone is a parameter with no default so
 * that a spec can pin one; in production the server's zone is the studio's.
 */
export function formatCooldownInstant(instant: Date, timeZone?: string): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(instant);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(instant);
  return `${day}, ${time}`;
}

/* ---- `/settings/security` (PAGE-ADM-25 → §25.9) ---------------------------------------------- */

export const SECURITY_TITLE = 'Security';
export const SECURITY_PASSKEYS_HEADING = 'Your passkeys';
export const SECURITY_SESSIONS_HEADING = 'Where you are signed in';
export const SECURITY_CODES_HEADING = 'Recovery codes';

/** §25.9's exact labels. The session one is "Sign out this device", not "Revoke". */
export const REVOKE_PASSKEY_LABEL = 'Revoke';
export const SIGN_OUT_THIS_DEVICE_LABEL = 'Sign out this device';
export const SIGN_OUT_EVERYWHERE_LABEL = 'Sign out everywhere';
export const GENERATE_NEW_CODES_LABEL = 'Generate new recovery codes';

/** AC-02.4 / `SEC-ADM-16`, verbatim, and the server is what says it. */
export const LAST_PASSKEY_COPY = 'You cannot remove your last passkey. Add another one first.';

/** `SEC-ADM-17`: the page asks for a fresh assertion before either credential action. */
export const STEP_UP_PROMPT_COPY = 'Confirm with your passkey to continue.';
export const STEP_UP_FAILED_COPY =
  'That passkey did not confirm it. Try again, or use another passkey.';

/** Column headings for the two lists. Plain words, because Aarti reads this on a phone. */
export const SECURITY_ADDED_LABEL = 'Added';
export const SECURITY_LAST_USED_LABEL = 'Last used';
export const SECURITY_FIRST_SEEN_LABEL = 'First seen';
export const SECURITY_LAST_SEEN_LABEL = 'Last seen';
export const SECURITY_NEVER_USED_COPY = 'Not used yet';
export const SECURITY_UNKNOWN_CITY_COPY = 'Unknown city';
export const SECURITY_THIS_DEVICE_COPY = 'This device';

/** `PAGE-ADM-02`: the download is a plain `.txt`, named for the brand and the day. */
export function recoveryCodesFilename(brandName: string, at: Date): string {
  const slug = brandName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const day = at.toISOString().slice(0, 'YYYY-MM-DD'.length);
  return `${slug}-recovery-codes-${day}.txt`;
}
