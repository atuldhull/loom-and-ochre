import { ImageFrame } from '@repo/ui';

/**
 * The portrait hero (phase 14d §2B section 1; PRD §5.1.16). It is the LCP (§4 constraint 6): in the
 * initial HTML, `width`/`height` declared, `fetchpriority="high"`, `loading="eager"` — NEVER lazy.
 *
 * §5.1.16's mobile delta: 4:5, FULL-BLEED. The frame is `width: 100%` of the section (which is the
 * viewport width) — never `100vw`, so a desktop scrollbar cannot create a horizontal scroll (AC 10);
 * in landscape it insets by `env(safe-area-inset-*)` so a notch never eats the photograph. The frame
 * reserves its box from a fixed ratio, so the image's arrival shifts nothing (CLS 0.00, UX-039).
 * When the portrait cannot be resolved, the sunken frame IS the placeholder (UX-008) — never a 500,
 * never a broken box, and the story still reads.
 *
 * `radius.none` and `elevation.0`: imagery is flat here (canon §5).
 */
export function StudioPortrait({
  image,
}: {
  readonly image: {
    readonly src: string;
    readonly alt: string;
    readonly width: number;
    readonly height: number;
  } | null;
}) {
  return (
    <div className="ui-studio-portrait">
      <ImageFrame
        source={image}
        seed="studio-portrait"
        frameClassName="ui-studio-portrait__frame"
        imageClassName="ui-studio-portrait__image"
        loading="eager"
        fetchPriority="high"
      />
    </div>
  );
}
