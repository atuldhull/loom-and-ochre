/**
 * The class joiner. Not a design decision — just the boring one.
 *
 * `eslint-rules/no-arbitrary-values` lints the string arguments of `cn()` exactly as it lints a
 * `className` literal, so an arbitrary Tailwind value cannot sneak in through here.
 */
export function cn(...parts: readonly (string | false | null | undefined)[]): string {
  return parts
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .join(' ');
}
