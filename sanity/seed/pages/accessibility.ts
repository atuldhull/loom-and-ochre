import { bullet, h2, p, page } from './blocks';

/**
 * /pages/accessibility — PRD §5.1.53. Two sentences are verbatim (phase 12D §2.6). It also
 * carries a DATED known-issues list, a named human contact and the one-working-day response
 * commitment the phase requires.
 */
export const accessibility = page({
  slug: 'accessibility',
  title: 'Accessibility',
  dek: 'What I have built so that everyone can use this site, what is not yet perfect, and how to reach a real person if something gets in your way.',
  seoTitle: 'Accessibility',
  seoDescription:
    'The studio builds to WCAG 2.2 Level AA, uses no accessibility overlay, keeps a dated list of known issues, and answers within one working day.',
  body: [
    p(
      'I want everyone to be able to look at the work and buy a piece, whatever device or assistive technology they use. This page is honest about how far I have got.',
    ),
    p(
      'We build to WCAG 2.2 Level AA, which is the level required by EN 301 549 and the European Accessibility Act.',
    ),
    p(
      'That means every control can be reached and used with a keyboard alone, focus is always visible, colour is never the only way information is carried, text meets contrast requirements, and every image that carries meaning has real, human-written alternative text describing what is in the picture.',
    ),
    h2('No overlay'),
    p(
      'We do not use an accessibility overlay. They do not work, and several are themselves the subject of litigation. We fixed the site instead.',
    ),
    p(
      'There is no widget to turn on, no floating button that promises to make the site accessible. The accessibility is built into the pages themselves, where it belongs.',
    ),
    h2('Known issues, as of 18 July 2026'),
    p('I would rather tell you what is not perfect than pretend it is. Right now:'),
    bullet(
      'The cm / inches measurement toggle needs JavaScript. Without it, sizes are shown in centimetres — accurate, just not switchable.',
    ),
    bullet(
      'The deep-zoom brushwork view falls back to a single large image on very old browsers that do not support pointer events.',
    ),
    bullet(
      'A few short studio videos have no captions because they carry no speech; they are marked as decorative so a screen reader skips them.',
    ),
    h2('Reach a person'),
    p(
      'If anything on this site gets in your way, write to me — Preeti, who makes and runs everything here. My email is on the contact page, and I answer accessibility messages within one working day. Tell me what you were trying to do and what stopped you, and I will fix it or find you another way to get it done.',
    ),
  ],
});
