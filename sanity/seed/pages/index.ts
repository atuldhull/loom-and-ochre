import { about } from './about';
import { accessibility } from './accessibility';
import type { SeedPage } from './blocks';
import { care } from './care';
import { contact } from './contact';
import { events } from './events';
import { faq } from './faq';
import { gpsr } from './gpsr';
import { privacy } from './privacy';
import { returns } from './returns';
import { shipping } from './shipping';
import { studio } from './studio';
import { terms } from './terms';

/**
 * The eleven PAGE documents — 12D's six policy pages, 12E's about/faq/care (§2.5), 14d's studio
 * (the Artisan story, read by the `/studio` route) and 14f's contact (the editorial preamble
 * above the form, read by the `/pages/contact` STATIC segment — not by `/pages/[slug]`, whose
 * `generateStaticParams` stays closed to the nine launch slugs). Each is real, first-person
 * studio copy — no lorem, no "TBD", no placeholder — carrying the sentences the phases lock
 * verbatim.
 */
export const seedPages: readonly SeedPage[] = [
  about,
  shipping,
  returns,
  care,
  faq,
  privacy,
  terms,
  accessibility,
  gpsr,
  studio,
  contact,
  events,
];
