import type { RulePack } from '../schemas.ts'

/**
 * Back end: authentication and web security: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const backendSecurity: RulePack = {
  id: 'backend-security',
  title: {
    en: 'Back end: authentication and web security',
    fr: 'Back : authentification et sécurité web',
  },
  description: {
    en: 'How your back end authenticates callers, checks access to a resource, hashes passwords, answers cross-origin requests, sets security headers, limits request rates and handles risky input.',
    fr: 'Comment votre back-end authentifie ses appelants, contrôle l’accès à une ressource, hache les mots de passe, répond aux requêtes cross-origin, pose les en-têtes de sécurité, limite le débit des requêtes et traite les entrées à risque.',
  },
  sections: ['Authentication and web security'],
  groups: [
    {
      slot: 'backend.auth-strategy',
      section: 'Authentication and web security',
      label: {
        en: 'Callers are authenticated with:',
        fr: 'Les appelants sont authentifiés par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'session',
          label: {
            en: 'A server-side session behind a cookie',
            fr: 'Une session côté serveur derrière un cookie',
          },
          lines: [
            'Sessions live on the server behind a cookie set `HttpOnly; Secure; SameSite=Lax` or stricter: never put a session id or a token in `localStorage` or a URL, renew the session id at login, and protect state-changing routes against CSRF.',
          ],
        },
        {
          id: 'jwt',
          label: {
            en: 'JWT access tokens',
            fr: 'Des jetons d’accès JWT',
          },
          lines: [
            'Access tokens are JWTs: verify signature, expected algorithm, issuer, audience and expiry on every request with the project’s helper, keep their lifetime short (5 to 15 minutes) next to a revocable refresh token, and never put a secret in the payload.',
          ],
        },
        {
          id: 'api-token',
          label: {
            en: 'Opaque tokens or API keys',
            fr: 'Des jetons opaques ou des clés d’API',
          },
          lines: [
            'Callers send an opaque token in `Authorization: Bearer`: store only its hash, show the value once at creation, give each token scopes and an expiry, and never accept one from a query string.',
          ],
        },
        {
          id: 'identity-provider',
          label: {
            en: 'An external identity provider (OpenID Connect, SAML)',
            fr: 'Un fournisseur d’identité externe (OpenID Connect, SAML)',
          },
          lines: [
            'Sign-in is delegated to an identity provider: use the authorization code flow with PKCE, validate `state` and the ID token (signature, issuer, audience, expiry), take the identity from the ID token, and never add a password login next to it.',
          ],
        },
        {
          id: 'other',
          label: {
            en: 'Something else',
            fr: 'Autre chose',
          },
          input: true,
          lines: [
            'Callers are authenticated with {value}: reuse the existing mechanism, and never add a second one next to it.',
          ],
        },
      ],
      lines: [
        'Authenticate through the existing middleware or guard only; never read credentials by hand in a route handler.',
      ],
    },
    {
      slot: 'backend.authorization',
      section: 'Authentication and web security',
      label: {
        en: 'Every route checks, on the server, that the caller may act on that exact resource.',
        fr: 'Chaque route vérifie, côté serveur, que l’appelant a le droit d’agir sur cette ressource précise.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'On every route that reads or changes a resource, check through the project’s authorization helper that it belongs to the caller; never trust an id from the URL or the body, and add a test that tries another user’s resource.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Access is checked by a layer above the handlers (gateway, global guard): do not repeat the check in each handler, but say when a new route is not covered by it.',
          ],
        },
      ],
    },
    {
      slot: 'backend.password-hashing',
      section: 'Authentication and web security',
      label: {
        en: 'Passwords are hashed with:',
        fr: 'Les mots de passe sont hachés avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'argon2id',
          label: {
            en: 'Argon2id',
            fr: 'Argon2id',
          },
          lines: [
            'Hash passwords with Argon2id through the project’s helper, with a salt per password and a cost tuned to about 100 to 300 ms; never use MD5, SHA-1 or SHA-256 for a password, even salted.',
          ],
        },
        {
          id: 'bcrypt',
          label: {
            en: 'bcrypt',
            fr: 'bcrypt',
          },
          lines: [
            'Hash passwords with bcrypt through the project’s helper; bcrypt ignores what comes after 72 bytes, so cap the accepted length, and never use MD5, SHA-1 or SHA-256 for a password, even salted.',
          ],
        },
        {
          id: 'scrypt',
          label: {
            en: 'scrypt',
            fr: 'scrypt',
          },
          lines: [
            'Hash passwords with scrypt through the project’s helper, with a salt per password; never use MD5, SHA-1 or SHA-256 for a password, even salted.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: the application stores no password',
            fr: 'Rien : l’application ne stocke aucun mot de passe',
          },
          lines: [
            'The application stores no password: never add a password column, a password login or a reset flow; sign-in stays with the existing provider.',
          ],
        },
      ],
      lines: [
        'Compare secrets and tokens in constant time (`crypto.timingSafeEqual`), and answer a failed sign-in the same way whether the account exists or not.',
      ],
    },
    {
      slot: 'api.cors',
      section: 'Authentication and web security',
      label: {
        en: 'Cross-origin requests from browsers (CORS) are:',
        fr: 'Les requêtes de navigateurs venant d’une autre origine (CORS) sont :',
      },
      pick: 'one',
      rules: [
        {
          id: 'allowlist',
          label: {
            en: 'Allowed for a list of known origins',
            fr: 'Autorisées pour une liste d’origines connues',
          },
          lines: [
            'CORS allows the origins of the configured list only: add an origin to that list, never answer `*` or reflect the `Origin` header, and never combine a wildcard with credentials.',
          ],
        },
        {
          id: 'same-origin',
          noAutomaticSuggestion: true,
          label: {
            en: 'Not allowed: the front end is on the same origin',
            fr: 'Refusées : le front est sur la même origine',
          },
          lines: [
            'The API sends no CORS headers because the front end is on the same origin: do not enable CORS to make a call pass.',
          ],
        },
        {
          id: 'open',
          label: {
            en: 'Allowed for any origin, without credentials (public API)',
            fr: 'Autorisées pour toute origine, sans identifiants (API publique)',
          },
          lines: [
            'CORS is open to any origin because the API is public: keep it without credentials (no cookies), and authenticate with a token in a header.',
          ],
        },
      ],
      lines: [
        'CORS only restrains browsers: it never replaces authentication or an authorization check.',
      ],
    },
    {
      slot: 'backend.security-headers',
      section: 'Authentication and web security',
      label: {
        en: 'Security headers (HSTS, Content-Security-Policy, `X-Content-Type-Options`…) are set by:',
        fr: 'Les en-têtes de sécurité (HSTS, Content-Security-Policy, `X-Content-Type-Options`…) sont posés par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'app',
          label: {
            en: 'The application (helmet or the framework’s equivalent)',
            fr: 'L’application (helmet ou l’équivalent du framework)',
          },
          lines: [
            'Security headers are set in one place in the application (HSTS, `X-Content-Type-Options: nosniff`, frame and content security policies): change them there, never per route, and never loosen a policy (`unsafe-inline`, `*`) without asking.',
          ],
        },
        {
          id: 'proxy',
          noAutomaticSuggestion: true,
          label: {
            en: 'The reverse proxy or the CDN',
            fr: 'Le reverse proxy ou le CDN',
          },
          lines: [
            'Security headers are set by the reverse proxy or the CDN: do not set them again in application code; when a change needs a header or a looser policy, say which one and where.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nobody yet',
            fr: 'Personne pour l’instant',
          },
          lines: [
            'No security headers are set yet: do not add a library for them unasked, but say so when a change serves HTML or sets a cookie.',
          ],
        },
      ],
    },
    {
      slot: 'backend.attack-surface',
      section: 'Authentication and web security',
      label: {
        en: 'The back end also:',
        fr: 'Le back-end, en plus :',
      },
      pick: 'many',
      rules: [
        {
          id: 'renders-html',
          label: {
            en: 'Renders HTML or emails that contain user content',
            fr: 'Produit du HTML ou des e-mails contenant du contenu utilisateur',
          },
          lines: [
            'Escape user content by default wherever it reaches HTML or an email, through the template engine’s auto-escaping; never build markup by string concatenation, and never mark user content as safe.',
          ],
        },
        {
          id: 'fetches-urls',
          label: {
            en: 'Fetches URLs given by users (webhooks, imports, previews)',
            fr: 'Appelle des URL fournies par les utilisateurs (webhooks, imports, aperçus)',
          },
          lines: [
            'Before fetching a URL given by a user, allow only `http` and `https`, resolve the host and refuse private, loopback, link-local and cloud metadata addresses, do not follow redirects unchecked, and set a timeout and a size limit.',
          ],
        },
        {
          id: 'uploads',
          label: {
            en: 'Accepts file uploads',
            fr: 'Accepte des envois de fichiers',
          },
          lines: [
            'For an upload, check type and size at the boundary, never trust the client’s file name or content type, store it outside the web root under a generated name, and serve it back with an explicit `Content-Type`.',
          ],
        },
        {
          id: 'runs-commands',
          label: {
            en: 'Runs commands or opens paths built from input',
            fr: 'Lance des commandes ou ouvre des chemins construits à partir d’entrées',
          },
          lines: [
            'Never pass input to a shell: use `execFile` or `spawn` with an argument array and no `shell` option, and resolve any path built from input against a fixed base folder, refusing what escapes it.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'None of these',
            fr: 'Rien de tout cela',
          },
          alone: true,
          lines: [
            'The back end renders no HTML, fetches no user-given URL, takes no upload and runs no command: when a change would start doing one of these, say so first.',
          ],
        },
      ],
    },
    {
      slot: 'api.rate-limiting',
      section: 'Authentication and web security',
      label: {
        en: 'Request rates are limited:',
        fr: 'Le débit des requêtes est limité :',
      },
      pick: 'one',
      rules: [
        {
          id: 'app',
          label: {
            en: 'In the application, with a shared counter',
            fr: 'Dans l’application, avec un compteur partagé',
          },
          lines: [
            'Rate limits live in the application, with counters in the shared store, never in process memory: put every new public or costly route (sign-in, password reset, search, export) behind the limiter, keyed by account or by IP, and answer 429 with `Retry-After`.',
          ],
        },
        {
          id: 'proxy',
          noAutomaticSuggestion: true,
          label: {
            en: 'At the reverse proxy or the API gateway',
            fr: 'Au niveau du reverse proxy ou de la passerelle d’API',
          },
          lines: [
            'Rate limits are set at the reverse proxy or the gateway: do not add a limiter in application code; say when a new route is costly or sensitive enough to need its own limit there.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nowhere',
            fr: 'Nulle part',
          },
          lines: [
            'No rate limit exists: do not add a limiter unasked, but say when a new route (sign-in, password reset, costly query) is open to abuse without one.',
          ],
        },
      ],
    },
  ],
}
