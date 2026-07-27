/** Tailwind v4 is a PostCSS plugin. That is the whole config; there is no `tailwind.config.js` in
 *  v4 — the theme lives in `src/app/globals.css`, mapped 1:1 onto the tokens. */
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};

export default config;
