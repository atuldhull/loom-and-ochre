import type { ReactElement } from 'react';

/**
 * `ui/security` — the Trusted Types `default` policy, installed as a nonce'd inline `<script>` that
 * is the FIRST child of `<head>` on BOTH origins (phase 49A §2.3; PRD §19.6.2 "Trusted Types",
 * `require-trusted-types-for 'script'`).
 *
 * **This module is imported by both the public storefront and the admin console, so it is kept
 * strictly origin-agnostic** — no admin string, no checkout string, no vendor SDK (`SEC-201`,
 * `SEC-207`; the bundle assertions run after it is added). It is a server component that emits one
 * `<script>`; it has no client hook, no state and no import beyond React's element type.
 *
 * The inline script installs a `default` Trusted Types policy so that, under
 * `require-trusted-types-for 'script'`, every DOM-XSS sink (`innerHTML`, `script.src`, …) is forced
 * through it:
 *
 *   - `createHTML` mirrors the server sanitiser's DENY rules (`core/catalog/story-html`): it THROWS
 *     on anything containing `<script`, an `on*=` event-handler attribute, or a `javascript:` /
 *     `data:` URL. Our HTML sinks only ever receive server-sanitised prose or typed JSON-LD, which
 *     carry none of those — so a throw here is an injection attempt, reported and refused.
 *   - `createScriptURL` accepts ONLY our own origin and `res.cloudinary.com`. Under hosted checkout
 *     there is NO gateway SDK URL to pin (`AMENDMENT-01`, `NFR-SEC-270`) — if a future change needs
 *     one, that is the violation to investigate, not a host to add here.
 *
 * Where Trusted Types is unsupported (Firefox, Safari) `window.trustedTypes` is absent, the policy
 * is not created, and `require-trusted-types-for` is a no-op — it costs nothing to ship there.
 *
 * The script is INLINE, so it adds bytes to the HTML document, not to the route's JS bundle: the
 * phase-49A "0 KB initial-route JS" budget is about the bundle, and this changes it by nothing.
 */

/**
 * The policy installer, as a self-contained IIFE string. No template interpolation of untrusted
 * data — the only dynamic value on the tag is the nonce, and that is an attribute, not script text.
 * Kept small and dependency-free so it can run before anything else on the page.
 */
const TRUSTED_TYPES_BOOTSTRAP_JS = [
  '(function(){',
  'var tt=window.trustedTypes;',
  'if(!tt||!tt.createPolicy)return;',
  // Report a refusal best-effort: a structured console line always, and a beacon to the same
  // CSP-report endpoint the header names so the violation reaches the one collector (Sentry, when
  // it is wired — phase 49x). Never throw from the reporter itself.
  'function report(kind,value){',
  "try{console.error('TRUSTED_TYPES_REFUSED '+kind+' '+String(value).slice(0,120));}catch(e){}",
  'try{if(navigator.sendBeacon){navigator.sendBeacon(',
  "'/api/csp-report',",
  'new Blob([JSON.stringify({"trusted-types":{kind:kind,sample:String(value).slice(0,120)}})],',
  "{type:'application/json'})",
  ');}}catch(e){}',
  '}',
  'try{',
  "tt.createPolicy('default',{",
  // createHTML: throw on the classic HTML-injection markers. Our sinks receive only server-
  // sanitised prose or typed JSON-LD, so a match is an injection attempt, not a false positive.
  'createHTML:function(s){',
  'var v=String(s);',
  "if(/<script/i.test(v)||/\\son[a-z]+\\s*=/i.test(v)||/(?:javascript|data)\\s*:/i.test(v)){",
  "report('createHTML',v);throw new TypeError('Blocked by Trusted Types default policy: unsafe HTML');",
  '}',
  'return v;',
  '},',
  // createScriptURL: same-origin, or res.cloudinary.com, and nothing else. No gateway SDK exists
  // under hosted checkout, so there is no third host to allow.
  'createScriptURL:function(u){',
  'var url;',
  'try{url=new URL(String(u),document.baseURI);}catch(e){',
  "report('createScriptURL',u);throw new TypeError('Blocked by Trusted Types default policy: bad script URL');",
  '}',
  "if(url.origin===window.location.origin||url.host==='res.cloudinary.com'){return String(u);}",
  "report('createScriptURL',u);throw new TypeError('Blocked by Trusted Types default policy: script URL not allow-listed');",
  '},',
  // createScript: allow (our scripts are nonce-gated by the CSP already); pass through unchanged.
  'createScript:function(s){return String(s);}',
  '});',
  '}catch(e){',
  // A policy named "default" already exists (double-mount, or a prior bootstrap). That is benign —
  // the first one stands and is the one that matters. Anything else is reported, never thrown.
  "if(!(e&&e.message&&/already exists/i.test(e.message))){report('createPolicy',e&&e.message);}",
  '}',
  '})();',
].join('');

export type TrustedTypesBootstrapProps = {
  /**
   * The per-response CSP nonce, forwarded from middleware (`x-nonce`). REQUIRED for the inline
   * script to execute under the nonce CSP — an un-nonced inline script is refused, and then Trusted
   * Types would never install. `null`/`undefined` renders nothing (a nonce-free response, e.g. the
   * frozen 404, has no React to protect anyway).
   */
  readonly nonce: string | null | undefined;
};

/** The nonce'd inline `<script>`. Place it as the FIRST child of `<head>` on both origins. */
export function TrustedTypesBootstrap({ nonce }: TrustedTypesBootstrapProps): ReactElement | null {
  if (nonce === null || nonce === undefined || nonce === '') return null;
  // `suppressHydrationWarning`: browsers hide a script's nonce from the DOM (it reads back as
  // ""), which React's dev build reports as an attribute mismatch on every page. Harmless.
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: TRUSTED_TYPES_BOOTSTRAP_JS }}
    />
  );
}
