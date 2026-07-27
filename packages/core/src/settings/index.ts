/**
 * core/settings — the Studio Profile identity registry (phase 34f).
 *
 * REACHABLE ONLY VIA THE `"./settings"` SUBPATH: `import { PROFILE_SETTING_KEYS } from
 * '@repo/core/settings'`. Like `core/actions` and `core/access`, it is DELIBERATELY ABSENT from
 * the core barrel (`packages/core/src/index.ts`), which is pulled into the public storefront
 * bundle — the Console's labels and help copy have no business there (`SEC-201` part 3).
 *
 * NOTE ON `core/settings/read.ts`: the 34f prompt names it, but 20a never created `core/settings/`
 * on disk. The runtime `Setting` reader is `db/repositories/settings.ts` (the `SettingsRepository`
 * port), and `studioProfile()` extends THAT — see the report. This module is the framework-free
 * registry the reader and the action both read.
 */

export {
  PROFILE_SETTING_KEYS,
  PROFILE_KEY_NAMES,
  PROFILE_KEY_BY_NAME,
  REQUIRED_PROFILE_KEYS,
  POSTAL_ADDRESS_PARTS,
  PROFILE_GROUPS,
  isProfileKey,
  goLiveSummary,
  normaliseInstagramHandle,
} from './profile-keys';
export type {
  ProfileKey,
  ProfileKeyDef,
  ProfileGroup,
  PostalAddressPart,
  StudioProfileValues,
  StudioPostalAddressValue,
  GoLiveSummary,
} from './profile-keys';
