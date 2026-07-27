import type { PortableText, PortableTextBlock } from '@repo/core';
import type { ReactNode } from 'react';

import { cn } from '../cn';

/**
 * PortableTextRenderer — the server-rendered editorial renderer (phase 12D §2.2).
 *
 * Renders exactly the four block types phase 12A defined and NOTHING else: the standard
 * `block` (paragraph, H2, H3, bullet/number lists), `imageBlock`, `productBlock` and
 * `pullQuote`. An UNRECOGNISED block type renders nothing and MUST NOT throw — a bad document
 * degrades a paragraph, never the whole page (§2.2).
 *
 * It emits NO `<h1>` — the page owns the single H1 (§2.2). A heading `block` maps to H2/H3/H4
 * only (an `h1` style is clamped to H2), so heading levels never skip and there is never a
 * second H1. No third-party script, no iframe, no embed — ever, on these routes (§2.2).
 *
 * `imageBlock` and `productBlock` need data this pure component cannot reach (a Cloudinary URL,
 * a live Postgres price), so they are delegated to `resolvers` the app supplies. The alt-text
 * rule (rule 5) lives HERE, though: an `imageBlock` with empty `altText` is OMITTED, never
 * rendered empty.
 */

/** Injected renderers for the two blocks that need app-side data (Cloudinary, Postgres). */
export type PortableTextResolvers = {
  /** Render one editorial image. Called only when `altText` is non-empty (the renderer guards). */
  readonly renderImageBlock: (args: {
    readonly mediaId: string;
    readonly altText: string;
  }) => ReactNode;
  /** Render one live product block (static shell + streamed price/availability). */
  readonly renderProductBlock: (args: { readonly productId: string }) => ReactNode;
};

type Span = { readonly _type?: string; readonly text?: unknown; readonly marks?: unknown };
type MarkDef = { readonly _key?: unknown; readonly _type?: unknown; readonly href?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.trim() === '' ? null : value;
}

/** One inline span: text wrapped by its decorator marks (strong / em) and link annotations. */
function renderSpan(span: Span, markDefs: readonly MarkDef[], key: string): ReactNode {
  const text = typeof span.text === 'string' ? span.text : '';
  if (text === '') return null;
  const marks = Array.isArray(span.marks)
    ? span.marks.filter((m): m is string => typeof m === 'string')
    : [];

  let node: ReactNode = text;
  // Decorators first (strong/em); an unknown decorator is ignored — the text still renders.
  if (marks.includes('strong')) node = <strong>{node}</strong>;
  if (marks.includes('em')) node = <em>{node}</em>;
  // A link annotation references a markDef by key; a missing/foreign scheme href is dropped.
  const linkDef = markDefs.find(
    (def) => def._type === 'link' && typeof def._key === 'string' && marks.includes(def._key),
  );
  const href = linkDef === undefined ? null : nonEmpty(linkDef.href);
  if (
    href !== null &&
    (href.startsWith('/') ||
      href.startsWith('https://') ||
      href.startsWith('http://') ||
      href.startsWith('mailto:'))
  ) {
    node = (
      <a className="ui-link ui-link--inline" href={href}>
        {node}
      </a>
    );
  }
  return <span key={key}>{node}</span>;
}

/** The children of a `block` as inline nodes. */
function renderChildren(block: Record<string, unknown>): ReactNode[] {
  const children = Array.isArray(block['children']) ? (block['children'] as Span[]) : [];
  const markDefs = Array.isArray(block['markDefs']) ? (block['markDefs'] as MarkDef[]) : [];
  return children.map((span, index) => renderSpan(span, markDefs, `s${String(index)}`));
}

/** A standard `block`: heading, or a paragraph. List items are handled by the grouping pass. */
function renderTextBlock(block: Record<string, unknown>, key: string): ReactNode {
  const style = typeof block['style'] === 'string' ? block['style'] : 'normal';
  const children = renderChildren(block);
  switch (style) {
    // An `h1` style is clamped to H2 — the page owns the only H1 (§2.2).
    case 'h1':
    case 'h2':
      return (
        <h2 key={key} className="mt-12 mb-3 font-display text-heading-l">
          {children}
        </h2>
      );
    case 'h3':
      return (
        <h3 key={key} className="mt-8 mb-2 font-display text-heading-m">
          {children}
        </h3>
      );
    case 'h4':
      return (
        <h4 key={key} className="mt-6 mb-2 text-heading-s">
          {children}
        </h4>
      );
    default:
      return (
        <p key={key} className="my-4 text-body-l text-ink-secondary">
          {children}
        </p>
      );
  }
}

/**
 * The renderer walks the block list once, grouping consecutive `listItem` blocks into a single
 * `<ul>`/`<ol>` so a bullet list is real list markup, not a run of paragraphs.
 */
export function PortableTextRenderer({
  blocks,
  resolvers,
}: {
  readonly blocks: PortableText;
  readonly resolvers: PortableTextResolvers;
}) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[]; startKey: string } | null = null;

  const flushList = (): void => {
    if (list === null) return;
    const { ordered, items, startKey } = list;
    out.push(
      ordered ? (
        <ol
          key={`ol-${startKey}`}
          className="my-4 list-decimal pl-6 text-body-l text-ink-secondary"
        >
          {items}
        </ol>
      ) : (
        <ul key={`ul-${startKey}`} className="my-4 list-disc pl-6 text-body-l text-ink-secondary">
          {items}
        </ul>
      ),
    );
    list = null;
  };

  blocks.forEach((rawBlock: PortableTextBlock, index) => {
    const key = `b${String(index)}`;
    if (!isRecord(rawBlock)) {
      flushList();
      return;
    }
    const block = rawBlock as Record<string, unknown>;
    const type = typeof block['_type'] === 'string' ? block['_type'] : '';

    if (type === 'block') {
      const listItem = block['listItem'];
      if (listItem === 'bullet' || listItem === 'number') {
        const ordered = listItem === 'number';
        if (list === null || list.ordered !== ordered) {
          flushList();
          list = { ordered, items: [], startKey: key };
        }
        list.items.push(
          <li key={key} className="my-1">
            {renderChildren(block)}
          </li>,
        );
        return;
      }
      flushList();
      out.push(renderTextBlock(block, key));
      return;
    }

    flushList();

    if (type === 'imageBlock') {
      const mediaId = nonEmpty(block['mediaId']);
      const altText = nonEmpty(block['altText']);
      // Rule 5: an image with no alt text is OMITTED, never rendered empty.
      if (mediaId === null || altText === null) return;
      out.push(
        <figure key={key} className="my-8">
          {resolvers.renderImageBlock({ mediaId, altText })}
        </figure>,
      );
      return;
    }

    if (type === 'productBlock') {
      const productId = nonEmpty(block['productId']);
      if (productId === null) return;
      out.push(<div key={key}>{resolvers.renderProductBlock({ productId })}</div>);
      return;
    }

    if (type === 'pullQuote') {
      const quote = nonEmpty(block['quote']);
      if (quote === null) return;
      const attribution = nonEmpty(block['attribution']);
      out.push(
        <blockquote key={key} className="my-8 border-l-2 border-accent pl-4">
          <p className="m-0 font-display text-heading-m text-ink-primary">{quote}</p>
          {attribution !== null && (
            <cite className="mt-2 block text-body-s text-ink-muted not-italic">{attribution}</cite>
          )}
        </blockquote>,
      );
      return;
    }

    // An unrecognised block type renders nothing and does not throw (§2.2).
  });

  flushList();
  return <div className={cn('ui-content-prose')}>{out}</div>;
}
