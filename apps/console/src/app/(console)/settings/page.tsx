import Link from 'next/link';

/**
 * `/settings` — the Settings index (phase 34f §2.4).
 *
 * Phase 31d shipped `/settings` bare (a placeholder pointing at phase 40) with `/settings/security`
 * as its only real sub-page. This gives it the index the owner needs to REACH her sub-pages from
 * the one nav source: **Security** (31d) and **Studio profile** (34f). It builds NO second security
 * page — it links to the one that exists.
 *
 * **Phase 40 (M3) extends this index** with its own ops sub-pages (Policies, Security/system). This
 * is the minimal M1 index that unblocks the owner today; 40a adds rows, it does not fork this.
 */
export const dynamic = 'force-dynamic';

const SETTINGS_LINKS: readonly { readonly label: string; readonly description: string; readonly route: string }[] = [
  {
    label: 'Studio profile',
    description: 'Your name, where you work, your portrait, and how people reach you.',
    route: '/settings/profile',
  },
  {
    label: 'Security',
    description: 'Your passkeys, the devices you are signed in on, and your recovery codes.',
    route: '/settings/security',
  },
];

export default function SettingsIndexPage() {
  return (
    <section className="console-settings-index">
      <h1 className="console-settings-index__title">Settings</h1>
      <ul className="console-settings-index__list">
        {SETTINGS_LINKS.map((link) => (
          <li key={link.route} className="console-settings-index__item">
            <Link className="console-settings-index__link" href={link.route}>
              <span className="console-settings-index__label">{link.label}</span>
              <span className="console-settings-index__description">{link.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
