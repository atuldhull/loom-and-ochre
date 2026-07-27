import type { RecoveryCodeCryptoPort, ScryptParams } from './crypto-port';
import { RECOVERY_SALT_BYTES, RECOVERY_SCRYPT_PARAMS } from './crypto-port';

/**
 * core/authz/recovery-code — minting, hashing and verifying the ten codes that are the ONLY way
 * back in when every passkey is gone (phase 31a §2.3; canon §8.2 #43, §13.4).
 *
 * THREE RULES, none of them negotiable:
 *   1. **A code is NEVER logged, never returned in an error, never stored in plaintext.** The
 *      only moment a plaintext code exists is the render that shows Aarti her ten codes.
 *   2. **`codeHash` is a per-row salt + `RECOVERY_CODE_PEPPER` through a SLOW KDF.** A recovery
 *      code carries 60 bits; a bare SHA-256 of one is a GPU afternoon. The salt is encoded
 *      INSIDE the hash string — canon #43's field list is exact and names no `salt` column.
 *   3. **Verification is constant time** (`timingSafeEqual`, never `===`).
 */

/** Ten per generation (canon §13.4). Regeneration revokes all ten and writes ten more. */
export const RECOVERY_CODE_COUNT = 10;

/**
 * Crockford base32 — no `I`, `L`, `O` or `U`, so a code read off a phone screen at 11pm cannot
 * be mistyped into a different valid code, and `U` cannot appear inside an accidental word.
 */
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** `XXXX-XXXX-XXXX` — twelve base32 characters, five bits each. */
const CODE_CHARS = 12;
const GROUP_SIZE = 4;

/**
 * Bits of entropy in ONE code: twelve Crockford characters is exactly 60 bits, and the phase
 * file fixes that format. The "≥ 100 bits" requirement is therefore about the SET — ten
 * independent draws is 600 bits, and no smaller number is reachable with a 12-character
 * alphabet-32 code. Guessing one specific live code is 1 in 2^60; guessing ANY of the ten is
 * 1 in 2^56.7, behind `SEC-235`'s rate limiter and `SEC-218`'s 24 h cool-down.
 */
export const RECOVERY_CODE_ENTROPY_BITS = 60;
export const RECOVERY_CODE_SET_ENTROPY_BITS = RECOVERY_CODE_ENTROPY_BITS * RECOVERY_CODE_COUNT;

const HASH_SCHEME = 'scrypt';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * `null` for anything that is not an even-length run of lowercase hex — never a throw.
 * The empty string is covered by the pattern (`+` needs at least one character), so there is no
 * separate length-zero guard: an unreachable branch is a branch nobody can test.
 */
function fromHex(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0) return null;
  if (!/^[0-9a-f]+$/.test(hex)) return null;

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Twelve Crockford characters from the low 60 bits of the drawn bytes. */
function encodeCode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  value &= (1n << BigInt(RECOVERY_CODE_ENTROPY_BITS)) - 1n;

  let out = '';
  for (let i = 0; i < CODE_CHARS; i += 1) {
    out = CROCKFORD_ALPHABET.charAt(Number(value & 31n)) + out;
    value >>= 5n;
  }
  return out;
}

/**
 * What a human typed, turned into what we hashed. Case is folded, separators and spaces are
 * dropped, and Crockford's confusable letters are mapped to their digits (`O`→`0`, `I`/`L`→`1`)
 * so that a correct code transcribed by eye still verifies.
 */
export function normalizeRecoveryCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

/** `XXXX-XXXX-XXXX`, from twelve normalized characters. */
function formatCode(chars: string): string {
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += GROUP_SIZE) {
    groups.push(chars.slice(i, i + GROUP_SIZE));
  }
  return groups.join('-');
}

/** Is this a syntactically possible code? Says nothing about whether it is a LIVE one. */
export function isWellFormedRecoveryCode(input: string): boolean {
  const normalized = normalizeRecoveryCode(input);
  if (normalized.length !== CODE_CHARS) return false;

  for (const char of normalized) {
    if (!CROCKFORD_ALPHABET.includes(char)) return false;
  }
  return true;
}

/**
 * Ten unique, formatted codes. The uniqueness loop is not paranoia about the CSPRNG — it is
 * there so that "ten codes" can never quietly mean "nine codes and a duplicate", which would
 * silently halve one of them.
 */
export function generateRecoveryCodes(crypto: RecoveryCodeCryptoPort): readonly string[] {
  const codes = new Set<string>();

  // 60 bits of entropy from 8 CSPRNG bytes; the top 4 bits are discarded by the mask.
  while (codes.size < RECOVERY_CODE_COUNT) {
    codes.add(encodeCode(crypto.randomBytes(8)));
  }

  return [...codes].map(formatCode);
}

/**
 * The KDF input. The pepper is server config (`RECOVERY_CODE_PEPPER`) and is NOT in the
 * database, so a stolen dump alone cannot be attacked offline. The separator cannot occur in a
 * normalized code, so `(code, pepper)` pairs cannot collide across the boundary.
 */
function kdfPassword(code: string, pepper: string): string {
  return `${normalizeRecoveryCode(code)}:${pepper}`;
}

function encodeParams(params: ScryptParams): string {
  return `N=${params.N},r=${params.r},p=${params.p}`;
}

/**
 * `scrypt$N=16384,r=8,p=1$<saltHex>$<hashHex>` — self-describing, so a future parameter change
 * can be rolled forward one row at a time, and salted per row with the salt INSIDE the string
 * (canon #43 names no `salt` column, and a column canon does not name is a schema change).
 */
export function hashRecoveryCode(
  code: string,
  salt: Uint8Array,
  pepper: string,
  crypto: RecoveryCodeCryptoPort,
  params: ScryptParams = RECOVERY_SCRYPT_PARAMS,
): string {
  const derived = crypto.scrypt(kdfPassword(code, pepper), salt, params);
  return `${HASH_SCHEME}$${encodeParams(params)}$${toHex(salt)}$${toHex(derived)}`;
}

/** Draws the per-row salt itself — the shape callers actually want when writing a new row. */
export function hashNewRecoveryCode(
  code: string,
  pepper: string,
  crypto: RecoveryCodeCryptoPort,
): string {
  return hashRecoveryCode(code, crypto.randomBytes(RECOVERY_SALT_BYTES), pepper, crypto);
}

type ParsedHash = {
  readonly params: ScryptParams;
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
};

/** `null` for anything malformed. A stored hash we cannot read is a code that cannot verify. */
function parseStoredHash(stored: string): ParsedHash | null {
  // The salt and digest segments are captured LOOSELY (`[^$]*`) and validated by `fromHex`,
  // rather than being spelled `[0-9a-f]+` here as well. One validator, one place — duplicating
  // it would leave `fromHex`'s own guards permanently unreachable, and an untestable guard on
  // an auth path is worse than no guard.
  const match = /^scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([^$]*)\$([^$]*)$/.exec(stored);
  if (match === null) return null;

  // `String(…)`, not `?? ''`: a capture group of a match that SUCCEEDED is never undefined, so
  // `??` would add a branch no test could ever reach — and an untestable branch in auth code is
  // exactly what the ≥95% gate exists to keep out.
  const salt = fromHex(String(match[4]));
  const hash = fromHex(String(match[5]));
  if (salt === null || hash === null) return null;

  return {
    params: {
      N: Number(match[1]),
      r: Number(match[2]),
      p: Number(match[3]),
      keyLengthBytes: hash.length,
    },
    salt,
    hash,
  };
}

/**
 * Constant-time verification against ONE stored hash. The caller walks the admin's live rows and
 * calls this for each — it must not short-circuit on the first mismatch's shape, which is why a
 * malformed stored hash returns `false` rather than throwing.
 *
 * `usedAt` / `revokedAt` are NOT consulted here: liveness is a property of the ROW and is
 * filtered in the repository (`db/repositories/admin-recovery-code.ts`), so a redeemed code
 * cannot be replayed even if this function is called with it.
 */
export function verifyRecoveryCode(
  code: string,
  storedHash: string,
  pepper: string,
  crypto: RecoveryCodeCryptoPort,
): boolean {
  const parsed = parseStoredHash(storedHash);
  if (parsed === null) return false;

  const derived = crypto.scrypt(kdfPassword(code, pepper), parsed.salt, parsed.params);
  return crypto.timingSafeEqual(derived, parsed.hash);
}
