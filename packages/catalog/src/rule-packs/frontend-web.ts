import type { RulePack } from '../schemas.ts'

/**
 * Front end: markup, accessibility and security: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const frontendWeb: RulePack = {
  id: 'frontend-web',
  title: {
    en: 'Front end: markup, accessibility and security',
    fr: 'Front : balisage, accessibilité et sécurité',
  },
  description: {
    en: 'How your pages are written and protected whatever the framework: script loading, semantic HTML, accessibility, CSS and animations, HTML from data, session tokens and Content-Security-Policy.',
    fr: 'Comment vos pages sont écrites et protégées quel que soit le framework : chargement des scripts, HTML sémantique, accessibilité, CSS et animations, HTML issu des données, jetons de session et Content-Security-Policy.',
  },
  sections: ['HTML, CSS and accessibility', 'Front-end security'],
  groups: [
    {
      slot: 'frontend.script-loading',
      section: 'HTML, CSS and accessibility',
      label: {
        en: 'No script blocks the parsing of the page: each one is a module, `defer` or `async`.',
        fr: "Aucun script ne bloque l'analyse de la page : chacun est un module, `defer` ou `async`.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Never add a classic blocking `<script>` to the `<head>`: load application code with `type="module"` or `defer`, and use `async` only for an independent script such as analytics, whose execution order is not guaranteed.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Keep the script tags as the pages already load them; do not convert them to `defer`, `async` or modules as a side effect of another change.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.animations',
      section: 'HTML, CSS and accessibility',
      label: {
        en: 'An animation only changes `transform` and `opacity`, never a size or a position.',
        fr: 'Une animation ne change que `transform` et `opacity`, jamais une taille ou une position.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Animate only `transform` and `opacity`, which the browser composites without layout or paint; never animate `width`, `height`, `top`, `left` or `margin`, and honour `prefers-reduced-motion`.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Animating a size or a position is accepted on a small isolated element; never on a list, a table or a container that makes the rest of the page reflow.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.semantic-html',
      section: 'HTML, CSS and accessibility',
      label: {
        en: 'I use the native HTML element for the job before a `div` with a role.',
        fr: "J'utilise l'élément HTML natif qui convient avant un `div` avec un rôle.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Use the native element for the job (`button`, `a`, `nav`, `main`, `header`, `table`, `label`): never a clickable `div`, always `type="button"` on a button that does not submit, and an ARIA role only when no native element fits.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Generic elements are accepted where the component library needs them; give each interactive one a role, `tabindex="0"` and keyboard handlers for Enter and Space.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.accessibility',
      section: 'HTML, CSS and accessibility',
      label: {
        en: 'The accessibility level the interface must reach:',
        fr: "Le niveau d'accessibilité que l'interface doit atteindre :",
      },
      pick: 'one',
      rules: [
        {
          id: 'wcag-aa',
          label: {
            en: 'WCAG 2.2 AA',
            fr: 'WCAG 2.2 AA',
          },
          lines: [
            'Meet WCAG 2.2 AA: contrast of 4.5:1 for text and 3:1 for large text and interface elements, targets of at least 24 x 24 px, a `<label>` for every field, an `aria-label` on every icon button, and no state shown by colour alone.',
            'Everything must be reachable and usable with the keyboard, in a logical Tab order, with a visible focus: never write `outline: none` without a replacement focus style.',
          ],
        },
        {
          id: 'basics',
          label: {
            en: 'The basics: labels, keyboard, visible focus',
            fr: 'Les bases : labels, clavier, focus visible',
          },
          lines: [
            'Keep the accessibility basics: a label for every field, an accessible name on every icon button, everything reachable with Tab, and never `outline: none` without a replacement focus style.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'No stated goal',
            fr: 'Aucun objectif fixé',
          },
          lines: [
            'Accessibility has no stated goal here: do not rework markup or add ARIA attributes for it unasked, and never remove the labels, roles or focus styles that exist.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.css',
      section: 'HTML, CSS and accessibility',
      label: {
        en: 'In its styles, the project:',
        fr: 'Dans ses styles, le projet :',
      },
      pick: 'many',
      rules: [
        {
          id: 'tokens',
          label: {
            en: 'Takes colours, spacing and sizes from design tokens',
            fr: 'Prend couleurs, espacements et tailles dans des design tokens',
          },
          lines: [
            'Take every colour, spacing and font size from the design tokens (CSS variables or the theme configuration); never write a raw hex colour or a one-off pixel value, and add a token when one is missing.',
          ],
        },
        {
          id: 'flex-grid',
          label: {
            en: 'Lays out with flexbox and grid only',
            fr: 'Met en page avec flexbox et grid uniquement',
          },
          lines: [
            'Lay out with flexbox for one axis and grid for rows and columns together; never floats, tables for layout, or absolute positioning and fixed pixel widths to place page content.',
          ],
        },
        {
          id: 'mobile-first',
          label: {
            en: 'Is written mobile first',
            fr: "Est écrit d'abord pour mobile",
          },
          lines: [
            'Write styles for the narrow screen first and add wider breakpoints on top with the breakpoints the project defines; check every new screen at phone width.',
          ],
        },
        {
          id: 'dark-mode',
          label: {
            en: 'Has a dark theme',
            fr: 'A un thème sombre',
          },
          lines: [
            'Every screen has a light and a dark theme: use the theme variables for colours, never a colour that only works on one background, and check both themes after a visual change.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.raw-html',
      section: 'Front-end security',
      label: {
        en: 'HTML that comes from a user or from the server is rendered:',
        fr: "Du HTML qui vient d'un utilisateur ou du serveur est affiché :",
      },
      pick: 'one',
      rules: [
        {
          id: 'never',
          label: {
            en: 'Never: as text only',
            fr: 'Jamais : seulement comme du texte',
          },
          lines: [
            'Never use `dangerouslySetInnerHTML`, `innerHTML` or a ref to inject markup: render every user or server value as text and let React escape it.',
          ],
        },
        {
          id: 'sanitized',
          label: {
            en: 'After sanitising it (DOMPurify or equivalent)',
            fr: "Après l'avoir assaini (DOMPurify ou équivalent)",
          },
          lines: [
            'Raw HTML reaches the page only through the existing sanitising helper (DOMPurify or equivalent), called right where `dangerouslySetInnerHTML` is used; never inject a string that skipped it, and render everything else as text.',
          ],
        },
        {
          id: 'own-content',
          label: {
            en: 'Only when the project produced it itself',
            fr: "Seulement quand le projet l'a produit lui-même",
          },
          lines: [
            'Raw HTML is injected only when the project itself produced it (compiled content, static templates): never pass a value that a user or an external service can influence to `dangerouslySetInnerHTML` or `innerHTML`.',
          ],
        },
      ],
      lines: [
        'Before putting a URL taken from data into `href` or `src`, check that it is relative or starts with `https:`; never let a `javascript:` URL through, and never build code from data with `eval` or `new Function`.',
      ],
    },
    {
      slot: 'frontend.token-storage',
      section: 'Front-end security',
      label: {
        en: 'The session or access token is kept:',
        fr: "Le jeton de session ou d'accès est gardé :",
      },
      pick: 'one',
      rules: [
        {
          id: 'httponly-cookie',
          label: {
            en: 'In an `HttpOnly` cookie',
            fr: 'Dans un cookie `HttpOnly`',
          },
          lines: [
            'The session lives in an `HttpOnly` cookie that scripts cannot read: never store a token in `localStorage`, `sessionStorage` or a readable cookie, send requests with credentials, and keep the `SameSite` or anti-CSRF token protection on every state-changing request.',
          ],
        },
        {
          id: 'memory',
          label: {
            en: 'In memory, renewed through an `HttpOnly` refresh cookie',
            fr: 'En mémoire, renouvelé par un cookie de rafraîchissement `HttpOnly`',
          },
          lines: [
            'The access token lives in memory only and is renewed through the `HttpOnly` refresh cookie: never write it to `localStorage`, `sessionStorage`, a readable cookie or a URL, and expect it to be gone after a reload.',
          ],
        },
        {
          id: 'web-storage',
          label: {
            en: 'In `localStorage` or `sessionStorage`',
            fr: 'Dans `localStorage` ou `sessionStorage`',
          },
          lines: [
            'The token is kept in web storage today: do not move it unasked, read and write it through the existing helper only, never log it or put it in a URL, and say that any injected script can read it when you touch that code.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nowhere: the app has no sign-in',
            fr: "Nulle part : l'appli n'a pas de connexion",
          },
          lines: [
            'The app has no sign-in: do not add authentication, token handling or storage of credentials unasked.',
          ],
        },
      ],
      lines: [
        'Hiding a button or a route is not access control, and CORS only restrains browsers: the server must refuse what the user may not do, so never treat a client-side check as the protection.',
        'Never put a private key or a secret in front-end code or in a bundled environment variable (`VITE_*`, `NEXT_PUBLIC_*`): everything shipped to the browser is public.',
      ],
    },
    {
      slot: 'frontend.csp',
      section: 'Front-end security',
      label: {
        en: 'A Content-Security-Policy is served:',
        fr: 'Une Content-Security-Policy est servie :',
      },
      pick: 'one',
      rules: [
        {
          id: 'strict',
          label: {
            en: 'Strict: no inline script, listed sources only',
            fr: 'Stricte : aucun script en ligne, seulement les sources listées',
          },
          lines: [
            'A strict Content-Security-Policy is served: never add an inline script, an inline event handler, `eval` or a resource from an unlisted origin; when a new source is truly needed, change the policy in the same change and say so.',
          ],
        },
        {
          id: 'loose',
          label: {
            en: 'With exceptions (`unsafe-inline`, wide sources)',
            fr: 'Avec des exceptions (`unsafe-inline`, sources larges)',
          },
          lines: [
            'The Content-Security-Policy still allows inline code or wide sources: never rely on that allowance in new code (no inline script or handler, no `eval`), and never widen the policy further without asking.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'None',
            fr: 'Aucune',
          },
          lines: [
            'No Content-Security-Policy is served: do not add one unasked, and still write code that would pass a strict one (no inline script, no inline event handler, no `eval`).',
          ],
        },
      ],
    },
  ],
}
