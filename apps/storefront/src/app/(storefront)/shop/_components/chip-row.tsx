/**
 * A chip row of Category links — phase 07c §2.4 items 3 and 8 (PRD §6.13: the L1 PLP links its
 * leaves above the grid; the L2 PLP links its siblings below it).
 *
 * These are REAL `<a href>` PATH links to `/shop/{cat}/{sub}` — never a query param: there is
 * no `category` facet param in the §17.2.1 register and this phase does not invent one.
 */

export type Chip = {
  readonly label: string;
  readonly href: string;
};

export function ChipRow({
  label,
  chips,
}: {
  readonly label: string;
  readonly chips: readonly Chip[];
}) {
  return (
    <nav aria-label={label}>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {chips.map((chip) => (
          <li key={chip.href}>
            {/* min-h-10 = 40px: comfortably over the 24px floor, thumb-sized (A11Y-204). */}
            <a
              className="inline-flex min-h-10 items-center rounded-pill border border-line-strong px-4 text-label text-ink-primary hover:bg-accent-wash"
              href={chip.href}
            >
              {chip.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
