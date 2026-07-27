import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cn } from '../cn';

/**
 * Button — FR-DS-047.
 *
 * A `<button>`. Always (FR-DS-046). An `<a>` styled as a button is permitted only when it
 * navigates, and that is what `<Link variant="standalone">` is for; a `<div onClick>` is a build
 * error, not a style choice.
 *
 * `primary` is `ink.primary` fill with `ink.inverse` text — NEVER `accent`. The accent budget
 * (FR-DS-001) is spent on links and the focus ring. A terracotta button would spend it here.
 *
 * `destructive` exists in the union because this package is shared with the admin origin, where
 * Delete / Refund / Cancel live. **FR-DS-047: it never appears on the storefront.** Nothing in this
 * phase renders it except the token gallery.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'icon';

/** lg = 52px · md = 44px (the default) · sm = 36px · icon-md = 44×44 · icon-sm = 32 visual / 44 hit. */
export type ButtonSize = 'lg' | 'md' | 'sm' | 'icon-md' | 'icon-sm';

export const BUTTON_VARIANTS: readonly ButtonVariant[] = [
  'primary',
  'secondary',
  'ghost',
  'destructive',
  'icon',
];

export const BUTTON_SIZES: readonly ButtonSize[] = ['lg', 'md', 'sm', 'icon-md', 'icon-sm'];

type NativeButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'className'>;

type BaseProps = NativeButtonProps & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
  /**
   * In flight. The control keeps its exact measured width (the label stays in the box, invisible,
   * holding it open), its label is replaced by a spinner and the verb in progress, and it is
   * `aria-busy`. It is NOT `disabled`: disabling a focused button throws focus to `<body>`, which
   * is a worse defect than the one we would be preventing. Double-submit is made harmless
   * server-side by an idempotency key (canon §6, rule 10) — that is the guard that actually holds.
   */
  loading?: boolean;
  /** "Adding…", "Placing order…". A verb in progress, in sentence case. */
  loadingLabel?: string;
};

/**
 * FR-DS-043: **a disabled control always says why, in words, within one line of itself.**
 * The type system enforces it — you cannot disable a Button without giving the reason. If you
 * cannot explain it, do not render the control at all (which is why a SOLD_ARCHIVED PDP removes
 * Add-to-cart from the DOM rather than disabling it).
 */
type DisabledProps = BaseProps & { disabled: true; disabledReason: string };
type EnabledProps = BaseProps & { disabled?: false; disabledReason?: never };

export type ButtonProps = DisabledProps | EnabledProps;

const VARIANT_CLASS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'ui-button--primary',
  secondary: 'ui-button--secondary',
  ghost: 'ui-button--ghost',
  destructive: 'ui-button--destructive',
  icon: 'ui-button--icon',
};

const SIZE_CLASS: Readonly<Record<ButtonSize, string>> = {
  lg: 'ui-button--lg',
  md: 'ui-button--md',
  sm: 'ui-button--sm',
  'icon-md': 'ui-button--icon-md',
  'icon-sm': 'ui-button--icon-sm',
};

export function Button(props: ButtonProps) {
  const {
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingLabel,
    disabled = false,
    disabledReason,
    children,
    id,
    ...rest
  } = props as BaseProps & { disabled?: boolean; disabledReason?: string };

  const reasonId = disabled && id !== undefined ? `${id}-reason` : undefined;

  const button = (
    <button
      {...rest}
      id={id}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      aria-describedby={reasonId ?? rest['aria-describedby']}
      className={cn('ui-button', VARIANT_CLASS[variant], SIZE_CLASS[size])}
      data-loading={loading ? 'true' : undefined}
    >
      {/* Both layers occupy the same grid cell, so the label holds the width open while the
          spinner is showing and the control never reflows mid-action. */}
      <span className="ui-button__label" aria-hidden={loading || undefined}>
        {children}
      </span>
      {loading ? (
        <span className="ui-button__busy">
          <span className="ui-button__spinner" aria-hidden="true" />
          {loadingLabel ?? 'Working…'}
        </span>
      ) : null}
    </button>
  );

  if (!disabled || disabledReason === undefined) return button;

  return (
    <span className="ui-button-shell">
      {button}
      <span className="ui-button__reason" id={reasonId}>
        {disabledReason}
      </span>
    </span>
  );
}
