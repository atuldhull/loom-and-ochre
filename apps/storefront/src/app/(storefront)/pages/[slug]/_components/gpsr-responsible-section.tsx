import { settingsRepository } from '@repo/db/repositories/settings';

/**
 * The GPSR "responsible person" section on `/pages/gpsr` (phase 12D §2.6 — OQ-04 is open, so
 * BOTH branches are built and neither is invented).
 *
 * The branch is decided by the `euResponsiblePerson` `Setting` row, read LIVE per request (the
 * route is `force-dynamic`, this is not cached), so inserting the row by hand flips the page to
 * branch (a) with NO deploy, and deleting it flips back to (b) (NN-07 / AC 9):
 *
 *  - (a) PRESENT — the row exists AND yields a non-empty name AND a non-empty address: render
 *    the appointed representative's name and address, READ FROM `Setting`. Never hard-coded,
 *    never in the seed copy, never in an env var.
 *  - (b) ABSENT — anything else: the honest "I cannot currently sell into the EU" explanation,
 *    with a waitlist link.
 *
 * Phase 5 seeded the ROW with a JSON `null` value (a BLOCKED OQ-04 field — repo-state), which
 * is ABSENT under the rule above, so branch (b) is what renders today — and that is correct.
 * There is no EU name or address anywhere in the repo; a `grep` proves it (AC 9).
 */
export async function GpsrResponsibleSection() {
  const representative = await settingsRepository.getEuResponsiblePerson();

  if (representative === null) {
    // Branch (b): honest, first-person, no invented representative.
    return (
      <section className="mt-8" aria-labelledby="gpsr-eu-heading">
        <h2 id="gpsr-eu-heading" className="mt-12 mb-3 font-display text-heading-l">
          Selling into the European Union
        </h2>
        <p className="my-4 text-body-l text-ink-secondary">
          I can&apos;t ship into the European Union or Northern Ireland yet. The EU&apos;s General
          Product Safety Regulation asks every seller to name a person or business inside the EU who
          is responsible for the safety of what I send there, and I haven&apos;t appointed one.
          Rather than pretend otherwise, I&apos;ve switched EU delivery off until I have a real
          representative to name here.
        </p>
        {/* D1 (14g): `/waitlist` is phase 41 (M4) and does not exist — the invitation goes to
            the contact page, which is where every enquiry reaches a human today. */}
        <p className="my-4 text-body-l text-ink-secondary">
          If you&apos;re in the EU and you&apos;d like a piece, write to me and I&apos;ll tell you
          the moment I can ship to you properly.
        </p>
        <p className="my-4 text-body-m">
          <a className="ui-link ui-link--inline" href="/pages/contact">
            Write to the studio
          </a>
        </p>
      </section>
    );
  }

  // Branch (a): the appointed representative, name and address read from Setting at render.
  return (
    <section className="mt-8" aria-labelledby="gpsr-eu-heading">
      <h2 id="gpsr-eu-heading" className="mt-12 mb-3 font-display text-heading-l">
        EU responsible person
      </h2>
      <p className="my-4 text-body-l text-ink-secondary">
        Under the European Union&apos;s General Product Safety Regulation, the person responsible
        for the safety of the pieces I send into the EU is:
      </p>
      <address className="my-4 text-body-l not-italic text-ink-primary">
        <span className="block font-medium">{representative.name}</span>
        <span className="block whitespace-pre-line">{representative.address}</span>
      </address>
    </section>
  );
}
