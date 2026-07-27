// A deliberately-illegal fixture: badge copy composed outside core/catalog/badge.ts
// (phase 9b AC 9 — the copy-lint must fail this tree by name).
export function PlantedBadge() {
  return <span>Small batch</span>;
}
