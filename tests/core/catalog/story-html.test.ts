import { sanitizeStoryHtml } from '@repo/core';
import { describe, expect, it } from 'vitest';

/** Phase 10a §2.2 — §7.11's server-side sanitisation (OWASP A05): allowlist, no attributes. */

describe('sanitizeStoryHtml', () => {
  it('given honest prose markup, when sanitised, then it passes through unchanged', () => {
    expect(sanitizeStoryHtml('<p>I dyed this <em>over two days</em> in April.</p>')).toBe(
      '<p>I dyed this <em>over two days</em> in April.</p>',
    );
  });

  it('given a script tag, when sanitised, then the tag is stripped whole', () => {
    expect(sanitizeStoryHtml('<p>Hello<script>alert(1)</script></p>')).toBe('<p>Helloalert(1)</p>');
  });

  it('given an iframe or inline style or event handler, when sanitised, then no attribute survives', () => {
    expect(sanitizeStoryHtml('<iframe src="https://evil.example"></iframe><p>ok</p>')).toBe(
      '<p>ok</p>',
    );
    // The attribute-carrying open tag is stripped whole; the bare close tag survives as
    // harmless structure (attribute-free by construction).
    expect(sanitizeStoryHtml('<p style="color:red" onclick="x()">styled</p>')).toBe('styled</p>');
    expect(sanitizeStoryHtml('<p><a href="javascript:alert(1)">link</a></p>')).toBe('<p>link</p>');
  });

  it('given blank or tags-only input, when sanitised, then null — the block is absent (§7.11)', () => {
    expect(sanitizeStoryHtml(null)).toBeNull();
    expect(sanitizeStoryHtml('   ')).toBeNull();
    expect(sanitizeStoryHtml('<p></p><br>')).toBeNull();
  });

  it('given a self-closing br and a blockquote, when sanitised, then both survive bare', () => {
    expect(sanitizeStoryHtml('<p>one<br />two</p><blockquote>said</blockquote>')).toBe(
      '<p>one<br />two</p><blockquote>said</blockquote>',
    );
  });
});
