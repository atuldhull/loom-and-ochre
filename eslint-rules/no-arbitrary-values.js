/**
 * no-arbitrary-values — the rule that makes the token system true rather than aspirational.
 *
 * A design system is only a design system if it is the *only* way to get a value onto the screen.
 * Tailwind's arbitrary-value syntax (`w-[13px]`, `text-[#ff0000]`, `p-[calc(100%-2px)]`) and a raw
 * literal in a `style={{}}` object are the two back doors, and both of them are how a system that
 * looked locked at the end of phase 2 has nineteen greys in it by phase 30.
 *
 * canon §9: "Authors must not invent tokens. If a value is not here, use the nearest one."
 * §13.14.1: "Adding a token is a canon change" — a Lead PM decision, not an author's.
 *
 * What it flags:
 *   1. Tailwind arbitrary-value syntax in a `className` / `class` string — including inside a
 *      template literal, and inside the string arguments of `clsx()` / `cn()` / `classNames()`.
 *   2. A raw hex colour, a `px` length or a `ms` duration in a `style={{}}` object.
 *
 * What it deliberately does NOT flag: `style={{ padding: 'var(--space-4)' }}`. A `var()` reference
 * IS the token, and forcing it through a class name would be ceremony.
 *
 * Scope (set in `eslint.config.mjs`): JSX/TS source in `packages/ui` and `apps/storefront`. It does
 * not lint `tokens.css`, `globals.css`, `styles.css` or the `@font-face` block — ESLint does not
 * read CSS at all, and those files are the one place a literal legitimately lives.
 */

/** `w-[13px]`, `text-[#ff0000]`, `grid-cols-[1fr_auto]`. Any bracketed segment in a class string. */
const ARBITRARY_VALUE = /\[[^\]]*\]/;

/** `#fff`, `#a64b2a`, `#a64b2acc`. */
const RAW_HEX = /#[0-9a-fA-F]{3,8}\b/;

/** `13px`, `1.5px`, `120ms`. Not `0` (which is unitless and harmless) and not `var(--…)`. */
const RAW_PX_OR_MS = /(?:^|[^-\w])\d*\.?\d+(?:px|ms)\b/;

const CLASS_ATTRIBUTES = new Set(['className', 'class']);
const CLASS_HELPERS = new Set(['cn', 'clsx', 'classNames', 'cx', 'twMerge']);

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Ban Tailwind arbitrary values and raw hex/px/ms literals. Tokens are the only values (canon §9).',
    },
    schema: [],
    messages: {
      arbitraryClass:
        'Arbitrary Tailwind value "{{ value }}". Tokens are the only values (canon §9). If no token fits, use the nearest one — inventing a token is a canon change (§13.14.1).',
      // No braces in this string, ever: ESLint reads `{{ … }}` as a placeholder, so a JSX example
      // written out here becomes an unsubstituted placeholder and the rule crashes its own tester.
      rawStyleValue:
        'Raw {{ kind }} literal "{{ value }}" in a style object. Reference a token instead — var(--space-4), var(--color-accent), var(--motion-base). Tokens are the only values (canon §9).',
    },
  },

  create(context) {
    /** Report every string literal that carries arbitrary-value syntax. */
    function checkClassString(node, value) {
      const match = ARBITRARY_VALUE.exec(value);
      if (match) {
        context.report({ node, messageId: 'arbitraryClass', data: { value: match[0] } });
      }
    }

    function checkClassNode(node) {
      if (!node) return;

      if (node.type === 'Literal' && typeof node.value === 'string') {
        checkClassString(node, node.value);
        return;
      }

      if (node.type === 'TemplateLiteral') {
        for (const quasi of node.quasis) {
          checkClassString(quasi, quasi.value.raw);
        }
        return;
      }

      if (node.type === 'JSXExpressionContainer') {
        checkClassNode(node.expression);
        return;
      }

      // A `cn(...)` call is NOT walked here: the CallExpression visitor below catches it wherever
      // it appears, and walking it from both places would report the same literal twice.
      if (node.type === 'LogicalExpression') {
        checkClassNode(node.left);
        checkClassNode(node.right);
        return;
      }

      if (node.type === 'ConditionalExpression') {
        checkClassNode(node.consequent);
        checkClassNode(node.alternate);
      }
    }

    return {
      JSXAttribute(node) {
        const attributeName = node.name.type === 'JSXIdentifier' ? node.name.name : null;
        if (attributeName === null) return;

        if (CLASS_ATTRIBUTES.has(attributeName)) {
          checkClassNode(node.value);
          return;
        }

        if (attributeName !== 'style') return;

        const value = node.value;
        if (!value || value.type !== 'JSXExpressionContainer') return;
        if (value.expression.type !== 'ObjectExpression') return;

        for (const property of value.expression.properties) {
          if (property.type !== 'Property') continue;
          const propertyValue = property.value;
          if (propertyValue.type !== 'Literal' || typeof propertyValue.value !== 'string') continue;

          if (RAW_HEX.test(propertyValue.value)) {
            context.report({
              node: propertyValue,
              messageId: 'rawStyleValue',
              data: { kind: 'hex colour', value: propertyValue.value },
            });
            continue;
          }

          if (RAW_PX_OR_MS.test(propertyValue.value)) {
            context.report({
              node: propertyValue,
              messageId: 'rawStyleValue',
              data: { kind: 'px/ms', value: propertyValue.value },
            });
          }
        }
      },

      // Every `cn()` / `clsx()` call, wherever it is — in a JSX attribute or in a plain
      // `const classes = cn('w-[13px]')`.
      CallExpression(node) {
        const callee = node.callee;
        const name = callee.type === 'Identifier' ? callee.name : null;
        if (name === null || !CLASS_HELPERS.has(name)) return;

        for (const argument of node.arguments) checkClassNode(argument);
      },
    };
  },
};

export default rule;
