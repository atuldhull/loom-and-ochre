import { h2, p, page } from './blocks';

/**
 * /pages/events — Exhibitions & Events. The studio has no dates to announce yet, so the page says
 * so plainly and tells people how to hear first; it never lists an invented show.
 */
export const events = page({
  slug: 'events',
  title: 'Exhibitions & Events',
  dek: 'Where to see the paintings in person — shows, fairs and open studio days.',
  seoTitle: 'Exhibitions & Events',
  seoDescription:
    'Upcoming exhibitions, art fairs and open studio days where you can see the paintings in person.',
  body: [
    p(
      'There are no exhibitions on the calendar right now. When a show, an art fair or an open studio day is confirmed, it will be listed here with the date, the place and the pieces that will hang there.',
    ),
    h2('Hear about it first'),
    p(
      'Write to the studio and ask to be told about the next show. If you are near New Jersey and would like to see a particular painting in person before you decide, write to me and we will find a time.',
    ),
  ],
});
