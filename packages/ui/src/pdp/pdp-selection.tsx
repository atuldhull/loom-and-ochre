'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/**
 * The PDP's ONE selection store (phase 9c). The client owns exactly one fact — the selected
 * `variantSlug` (constraint 1: the client picks a slug and nothing else) — and two element
 * registrations: the primary CTA (the sticky bar's IntersectionObserver target, §7.29) and
 * the variant picker (the bar's `Choose a size` scroll-and-focus target). Everything else a
 * selection changes is a pre-resolved server snapshot keyed by this slug (buy-box-model.ts).
 *
 * The URL mirrors the selection as `?variant={variantSlug}` via `history.replaceState` —
 * crawlable, shareable, bookmarkable, canonicalised to the bare `/products/{slug}` (§7.7.2).
 * Never a navigation, never a fetch (phase 9c §1.1.2).
 *
 * Phase 10's dimensions/weight modules read the selected `variantSlug` from THIS context —
 * the same way the buy box reads it (phase 9c §2.1's seam for the rest of AC-PDP-18).
 */

export type PdpSelection = {
  readonly selectedVariantSlug: string | null;
  readonly select: (variantSlug: string) => void;
  readonly registerCtaAnchor: (element: HTMLElement | null) => void;
  readonly getCtaAnchor: () => HTMLElement | null;
  readonly registerPicker: (element: HTMLElement | null) => void;
  readonly focusPicker: () => void;
};

const PdpSelectionContext = createContext<PdpSelection | null>(null);

function replaceVariantParam(variantSlug: string): void {
  /* v8 ignore next — SSR guard; selection only happens in a browser. */
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  url.searchParams.set('variant', variantSlug);
  // §7.7.2: history.replaceState — NOT a navigation. The canonical stays the bare slug.
  window.history.replaceState(window.history.state, '', url);
}

export function PdpSelectionProvider({
  initialVariantSlug,
  children,
}: {
  readonly initialVariantSlug: string | null;
  readonly children: ReactNode;
}) {
  const [selectedVariantSlug, setSelectedVariantSlug] = useState(initialVariantSlug);
  const ctaAnchorRef = useRef<HTMLElement | null>(null);
  const pickerRef = useRef<HTMLElement | null>(null);

  const select = useCallback((variantSlug: string) => {
    setSelectedVariantSlug(variantSlug);
    replaceVariantParam(variantSlug);
  }, []);

  const registerCtaAnchor = useCallback((element: HTMLElement | null) => {
    ctaAnchorRef.current = element;
  }, []);
  const getCtaAnchor = useCallback(() => ctaAnchorRef.current, []);
  const registerPicker = useCallback((element: HTMLElement | null) => {
    pickerRef.current = element;
  }, []);
  const focusPicker = useCallback(() => {
    const picker = pickerRef.current;
    if (picker === null) return;
    // §7.29: `Choose a size` scrolls to and focuses the picker — never a duplicate control.
    picker.scrollIntoView({ block: 'center' });
    const first = picker.querySelector<HTMLElement>('button:not([aria-disabled="true"])');
    (first ?? picker).focus();
  }, []);

  const value = useMemo<PdpSelection>(
    () => ({
      selectedVariantSlug,
      select,
      registerCtaAnchor,
      getCtaAnchor,
      registerPicker,
      focusPicker,
    }),
    [selectedVariantSlug, select, registerCtaAnchor, getCtaAnchor, registerPicker, focusPicker],
  );

  return <PdpSelectionContext.Provider value={value}>{children}</PdpSelectionContext.Provider>;
}

/**
 * Phase 10B: the AC-PDP-18 seam, taken (phase 9c §2.1's note — "phase 10's
 * dimensions/weight modules read the selected `variantSlug` from THIS context"). One pane
 * per variant, all server-rendered inside (the children ARE the server HTML — this
 * component only chooses which pane shows), swapped by the ONE client-owned fact. On a
 * server round-trip (`?variant=`) the provider's initial slug already names the resolved
 * variant, so the right pane is visible in the initial HTML — correct with JS disabled.
 * `isFallback` marks the pane shown when nothing is selected (a SOLD PDP still shows its
 * dimensions — honest provenance). Lives HERE, not in a new file: `UnitToggle` is 10B's
 * one new 'use client' file.
 */
export function PdpVariantPane({
  variantSlug,
  isFallback = false,
  children,
}: {
  readonly variantSlug: string;
  readonly isFallback?: boolean;
  readonly children: ReactNode;
}) {
  const { selectedVariantSlug } = usePdpSelection();
  const active = selectedVariantSlug === null ? isFallback : selectedVariantSlug === variantSlug;
  return (
    <div data-variant-pane={variantSlug} hidden={!active}>
      {children}
    </div>
  );
}

/**
 * Read the selection. Components render OUTSIDE a provider in unit tests (and the buy box
 * must stay renderable standalone), so a null context falls back to a local, self-contained
 * selection with the given initial slug — same behaviour, no shared bar.
 */
export function usePdpSelection(initialVariantSlug: string | null = null): PdpSelection {
  const context = useContext(PdpSelectionContext);
  const [localSlug, setLocalSlug] = useState(initialVariantSlug);
  const localAnchor = useRef<HTMLElement | null>(null);
  const localPicker = useRef<HTMLElement | null>(null);

  const localSelect = useCallback((variantSlug: string) => {
    setLocalSlug(variantSlug);
    replaceVariantParam(variantSlug);
  }, []);
  const localRegisterCtaAnchor = useCallback((element: HTMLElement | null) => {
    localAnchor.current = element;
  }, []);
  const localGetCtaAnchor = useCallback(() => localAnchor.current, []);
  const localRegisterPicker = useCallback((element: HTMLElement | null) => {
    localPicker.current = element;
  }, []);
  const localFocusPicker = useCallback(() => {
    localPicker.current?.focus();
  }, []);

  const local = useMemo<PdpSelection>(
    () => ({
      selectedVariantSlug: localSlug,
      select: localSelect,
      registerCtaAnchor: localRegisterCtaAnchor,
      getCtaAnchor: localGetCtaAnchor,
      registerPicker: localRegisterPicker,
      focusPicker: localFocusPicker,
    }),
    [
      localSlug,
      localSelect,
      localRegisterCtaAnchor,
      localGetCtaAnchor,
      localRegisterPicker,
      localFocusPicker,
    ],
  );

  return context ?? local;
}
