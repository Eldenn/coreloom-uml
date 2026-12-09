import type { RulePack } from '../schemas.ts'

/**
 * Front end: tools, tests and delivery: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const frontendTooling: RulePack = {
  id: 'frontend-tooling',
  title: {
    en: 'Front end: tools, tests and delivery',
    fr: 'Front : outils, tests et livraison',
  },
  description: {
    en: 'The tools around your front end: build tool, linter and formatter, test runner, what tests assert and how they reach the API, end-to-end tests, hosting, preview deployments and checks in a browser.',
    fr: 'Les outils autour de votre front : outil de build, linter et formateur, lanceur de tests, ce que les tests vérifient et comment ils joignent l’API, tests de bout en bout, hébergement, déploiements de prévisualisation et vérifications dans un navigateur.',
  },
  sections: [],
  groups: [
    {
      slot: 'frontend.test-runner',
      section: 'Testing',
      label: {
        en: 'Unit and component tests run with:',
        fr: 'Les tests unitaires et de composants tournent avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'vitest',
          label: {
            en: 'Vitest',
            fr: 'Vitest',
          },
          lines: [
            'Tests run with Vitest: write them like the existing ones (same file naming, same imports or globals), mock with `vi`, and never add Jest or its configuration.',
          ],
        },
        {
          id: 'jest',
          label: {
            en: 'Jest',
            fr: 'Jest',
          },
          lines: [
            'Tests run with Jest: write them like the existing ones, mock with `jest`, and do not migrate to another runner or add one beside it.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'No test runner',
            fr: 'Aucun lanceur de tests',
          },
          lines: [
            'No test runner is installed: do not add one unasked; say which logic would deserve a test.',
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
            'Tests run with {value}: write them like the existing ones and add no other runner.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.test-style',
      section: 'Testing',
      label: {
        en: 'A test asserts what the user sees, never the implementation.',
        fr: "Un test vérifie ce que voit l'utilisateur, jamais l'implémentation.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Test through what the user sees and does: find elements by role, label or text, drive them with user events, and assert on what is displayed, including the empty, loading and error states; never assert on internal state or on a call to an internal function.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'A test may check internals (state, calls to collaborators) when the visible result is hard to reach; prefer a test id to a CSS selector or a class name.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.test-network',
      section: 'Testing',
      label: {
        en: 'In tests, calls to the API are:',
        fr: "Dans les tests, les appels à l'API sont :",
      },
      pick: 'one',
      rules: [
        {
          id: 'msw',
          label: {
            en: 'Intercepted at the network level (MSW)',
            fr: 'Interceptés au niveau du réseau (MSW)',
          },
          lines: [
            'In tests, intercept network calls with MSW handlers kept with the existing ones; never mock `fetch` or the API client module, and cover the success, refused and server-error answers of a call.',
          ],
        },
        {
          id: 'module-mocks',
          label: {
            en: 'Replaced by a mock of the API client module',
            fr: "Remplacés par un mock du module client de l'API",
          },
          lines: [
            'In tests, replace the API client module with a mock as the existing tests do, type the mocked answers with the real response types, and cover the success and error answers of a call.',
          ],
        },
        {
          id: 'real',
          label: {
            en: 'Sent to a real test API',
            fr: 'Envoyés à une vraie API de test',
          },
          lines: [
            'Tests call a real test API: create the data a test needs and clean it up, never depend on data another test left, and never point a test at a shared or production environment.',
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
            'In tests, handle calls to the API with {value}, as the existing tests do, and cover the success and error answers of a call.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.e2e-tool',
      section: 'Testing',
      label: {
        en: 'End-to-end tests run with:',
        fr: 'Les tests de bout en bout tournent avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'playwright',
          label: {
            en: 'Playwright',
            fr: 'Playwright',
          },
          lines: [
            'End-to-end tests run with Playwright: locate by role, label or test id, rely on its auto-waiting assertions and never a fixed `waitForTimeout`, give each test its own data, and keep them for the critical journeys only.',
          ],
        },
        {
          id: 'cypress',
          label: {
            en: 'Cypress',
            fr: 'Cypress',
          },
          lines: [
            'End-to-end tests run with Cypress: select by role, label or a `data-` test attribute, wait on an assertion or an intercepted request and never a fixed `cy.wait(ms)`, give each test its own data, and keep them for the critical journeys only.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'There are none',
            fr: "Il n'y en a pas",
          },
          lines: [
            'There is no end-to-end suite: do not add a browser test tool unasked; cover the behaviour with component tests instead.',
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
            'End-to-end tests run with {value}: no fixed waits, its own data for each test, and the critical journeys only.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.preview-deploys',
      section: 'Workflow',
      label: {
        en: 'Each pull request gets its own preview deployment:',
        fr: 'Chaque pull request a son propre déploiement de prévisualisation :',
      },
      pick: 'one',
      rules: [
        {
          id: 'yes',
          label: {
            en: 'Yes',
            fr: 'Oui',
          },
          lines: [
            'Each pull request is deployed to its own preview URL: never hard-code the production origin or base path, and list in the pull request the screens and steps to check on the preview.',
          ],
        },
        {
          id: 'no',
          noAutomaticSuggestion: true,
          label: {
            en: 'No',
            fr: 'Non',
          },
          lines: [
            'There is no preview deployment: say in the pull request how to run the change locally and which screens to check.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.browser-check',
      section: 'Workflow',
      label: {
        en: 'The assistant checks a change to the interface in a real browser before handing back.',
        fr: "L'assistant vérifie un changement d'interface dans un vrai navigateur avant de rendre la main.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'After a change to the interface, run the app and check the changed screen in a browser before handing back: no error or warning in the console, the expected network requests, and the keyboard path; say what you checked.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Do not start the app or a browser to check a change: rely on types, lint and tests, and say what was not verified on screen.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.api-verification',
      section: 'Workflow',
      label: {
        en: 'The assistant checks that an API exists in the installed version before using it.',
        fr: "L'assistant vérifie qu'une API existe dans la version installée avant de l'utiliser.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Before using a library or browser API, check that it exists in the installed version (type definitions, package source or official documentation); never write a call from memory alone, and say what could not be verified.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Write library and browser API calls from what you know and let the type checker and the tests catch a wrong one; look an API up only when a check fails.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.bundler',
      section: 'Tooling',
      label: {
        en: 'The front end is built with:',
        fr: 'Le front est construit avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'vite',
          label: {
            en: 'Vite',
            fr: 'Vite',
          },
          lines: [
            'The build is Vite: put build settings in the existing Vite configuration, import assets through the bundler so that their file names are hashed, and never add a second bundler.',
          ],
        },
        {
          id: 'webpack',
          label: {
            en: 'webpack',
            fr: 'webpack',
          },
          lines: [
            'The build is webpack: change the existing configuration and its loaders rather than adding a tool beside it, and do not migrate to another bundler unasked.',
          ],
        },
        {
          id: 'framework',
          label: {
            en: 'The build of the framework',
            fr: 'Le build du framework',
          },
          lines: [
            "The framework's own build is used: configure it through the framework's configuration file only, and never add a bundler or a custom build step beside it.",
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
            'The build is {value}: change its existing configuration and never add a second bundler.',
          ],
        },
      ],
      lines: [
        'A passing build does not prove the types: the transpiler strips them unchecked, so run the type checker (`tsc --noEmit` or the project script) as well as the build, and check a build-related change in a production build, not only in the dev server.',
      ],
    },
    {
      slot: 'frontend.lint-format',
      section: 'Tooling',
      label: {
        en: 'Linting and formatting are done by:',
        fr: 'Le lint et la mise en forme sont faits par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'eslint-prettier',
          label: {
            en: 'ESLint and Prettier',
            fr: 'ESLint et Prettier',
          },
          lines: [
            'ESLint reports problems and Prettier formats: run both on the files you change, never format by hand against Prettier, never add a formatting rule to ESLint, and add no other linter or formatter.',
          ],
        },
        {
          id: 'biome',
          label: {
            en: 'Biome',
            fr: 'Biome',
          },
          lines: [
            'Biome lints and formats: run it on the files you change and fix what it reports; do not add ESLint, Prettier or their configuration files.',
          ],
        },
        {
          id: 'eslint',
          label: {
            en: 'ESLint alone',
            fr: 'ESLint seul',
          },
          lines: [
            'ESLint lints and no formatter runs: fix what it reports, follow the formatting of the surrounding code, and do not reformat lines you do not otherwise change.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing',
            fr: 'Rien',
          },
          lines: [
            'No linter or formatter is set up: follow the style of the surrounding code, do not reformat lines you do not otherwise change, and do not add a tool unasked.',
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
            'Lint and format with {value}: run it on the files you change and add no other linter or formatter.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.lint-suppressions',
      section: 'Tooling',
      label: {
        en: 'A lint error is fixed, never silenced with a disable comment.',
        fr: 'Une erreur de lint se corrige, elle ne se fait jamais taire par un commentaire.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Fix the code a lint rule reports: never add a disable or ignore comment, and never turn a rule off or loosen the configuration to make a change pass.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'A lint rule may be disabled on one line when following it makes the code worse: put the reason in the same comment, and never disable a rule for a whole file or in the configuration.',
          ],
        },
      ],
    },
    {
      slot: 'frontend.hosting',
      section: 'Tooling',
      label: {
        en: 'The front end is deployed as:',
        fr: 'Le front est déployé sous forme de :',
      },
      pick: 'one',
      rules: [
        {
          id: 'static',
          label: {
            en: 'Static files on a CDN or a static host',
            fr: 'Fichiers statiques sur un CDN ou un hébergeur statique',
          },
          lines: [
            "The front end ships as static files: nothing may need a server at runtime, and a client route must survive a reload through the host's rewrite of unknown paths to `index.html`; check that rewrite when routing changes.",
          ],
        },
        {
          id: 'platform',
          label: {
            en: 'A platform with serverless or edge functions',
            fr: 'Une plateforme avec fonctions serverless ou edge',
          },
          lines: [
            "The front end is deployed on a platform with serverless or edge functions: keep functions short and stateless, check that an API exists in that runtime before using a Node one, and keep configuration in the platform's environment settings.",
          ],
        },
        {
          id: 'server',
          label: {
            en: 'Our own server or container',
            fr: 'Notre propre serveur ou conteneur',
          },
          lines: [
            "The front end is served by the project's own server or container: change its configuration (rewrites, headers, runtime settings) in the repository, in the same change as the code that needs it.",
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
            'The front end is deployed with {value}: keep to what that host supports and do not add a second deployment target.',
          ],
        },
      ],
    },
  ],
}
