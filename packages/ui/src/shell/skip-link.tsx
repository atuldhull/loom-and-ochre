/**
 * SkipLink — A11Y-15, §16.4.4.
 *
 * The **first focusable element in the DOM**, visually hidden until focused. A real `<a href="#id">`
 * pointing at `<main id="main" tabIndex={-1}>`, so that Enter **moves focus**, not merely the
 * scroll position — a skip link that scrolls without moving focus has done nothing for the person
 * who needed it.
 */
export function SkipLink() {
  return (
    <a className="ui-skip-link" href="#main">
      Skip to main content
    </a>
  );
}
