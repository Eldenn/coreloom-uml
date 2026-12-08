import type { RulePack } from '../schemas.ts'

/**
 * Engineering practices, whatever the stack: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const engineeringPractices: RulePack = {
  id: 'engineering-practices',
  title: {
    en: 'Engineering practices',
    fr: 'Pratiques de développement',
  },
  description: {
    en: 'How your coding assistant works whatever the stack: comments and language, tests, size and planning of changes, package manager and checks.',
    fr: 'Comment votre assistant de code travaille quelle que soit la stack : commentaires et langue, tests, taille et préparation des changements, gestionnaire de paquets et vérifications.',
  },
  sections: [],
  groups: [
    {
      slot: 'style.comments',
      section: 'Working style',
      label: {
        en: 'A comment explains why, never what the code does.',
        fr: 'Un commentaire explique le pourquoi, jamais ce que fait le code.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: ['Comment only to explain why; never restate what the code does.'],
        },
        {
          id: 'disagree',
          lines: [
            'Comment non-obvious code, including what it does, so that it reads without its context.',
          ],
        },
      ],
    },
    {
      slot: 'style.code-language',
      section: 'Working style',
      label: {
        en: 'Language of identifiers, comments, messages and commits:',
        fr: 'Langue des identifiants, commentaires, messages et commits :',
      },
      pick: 'one',
      rules: [
        {
          id: 'english',
          label: {
            en: 'English, whatever language we talk in',
            fr: 'L’anglais, quelle que soit la langue de la conversation',
          },
          lines: [
            'Write identifiers, comments, log and error messages, and commit messages in English, whatever language the conversation is in.',
          ],
        },
        {
          id: 'other',
          label: {
            en: 'Another language',
            fr: 'Une autre langue',
          },
          input: true,
          lines: [
            'Write comments, log and error messages, and commit messages in {value}; keep identifiers in English.',
          ],
        },
      ],
    },
    {
      slot: 'style.docs-updates',
      section: 'Working style',
      label: {
        en: 'A change updates the documentation it makes wrong.',
        fr: 'Un changement met à jour la documentation qu’il rend fausse.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'When a change makes a README, a doc page or a docstring wrong, update it in the same change.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: ['Do not edit documentation unless asked to; mention what went out of date.'],
        },
      ],
    },
    {
      slot: 'testing.levels',
      section: 'Testing',
      label: {
        en: 'The assistant writes tests:',
        fr: "L'assistant écrit des tests :",
      },
      pick: 'many',
      rules: [
        {
          id: 'unit',
          label: {
            en: 'Unit',
            fr: 'Unitaires',
          },
          lines: ['Add or update unit tests for every change in logic.'],
        },
        {
          id: 'component',
          label: {
            en: 'Component',
            fr: 'De composants',
          },
          lines: ['Add or update component tests for every change in a component’s behaviour.'],
        },
        {
          id: 'e2e',
          label: {
            en: 'End-to-end',
            fr: 'De bout en bout',
          },
          lines: ['Add or update an end-to-end test when a user journey changes.'],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'None',
            fr: 'Aucun',
          },
          alone: true,
          lines: ['Do not write tests unless asked to.'],
        },
      ],
    },
    {
      slot: 'testing.bug-fixes',
      section: 'Testing',
      label: {
        en: 'A bug fix starts with a test that fails.',
        fr: 'La correction d’un bug commence par un test qui échoue.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Fix a bug by first writing a test that reproduces it and fails, then make it pass.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: ['A bug fix does not need its own test unless asked for.'],
        },
      ],
    },
    {
      slot: 'testing.mocks',
      section: 'Testing',
      label: {
        en: 'Tests may replace with a fake:',
        fr: 'Les tests peuvent remplacer par un faux :',
      },
      pick: 'one',
      rules: [
        {
          id: 'boundaries',
          label: {
            en: 'Only what leaves the process (network, clock, third-party services)',
            fr: 'Seulement ce qui sort du processus (réseau, horloge, services tiers)',
          },
          lines: [
            'Fake only what leaves the process (network, clock, randomness, third-party services); never mock a module of the code base to make a test pass.',
          ],
        },
        {
          id: 'collaborators',
          label: {
            en: 'Any collaborator of the unit under test',
            fr: 'Tout collaborateur de l’unité testée',
          },
          lines: [
            'Test a unit in isolation: replace its collaborators with fakes and assert on how they are called.',
          ],
        },
      ],
    },
    {
      slot: 'workflow.changes',
      section: 'Workflow',
      label: {
        en: 'I prefer small, frequent changes to large pull requests.',
        fr: 'Je préfère des changements petits et fréquents à de grosses PR.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Keep each change small and focused on one concern; split larger work into steps that each stand alone.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Deliver a feature as one complete change rather than a series of partial steps.',
          ],
        },
      ],
    },
    {
      slot: 'workflow.planning',
      section: 'Workflow',
      label: {
        en: 'Before a change, the assistant writes a plan:',
        fr: 'Avant un changement, l’assistant écrit un plan :',
      },
      pick: 'one',
      rules: [
        {
          id: 'always',
          label: {
            en: 'Always, and waits for my go-ahead',
            fr: 'Toujours, et attend mon feu vert',
          },
          lines: [
            'Before editing, write a short plan (files to change, approach, how it will be checked) and wait for approval.',
          ],
        },
        {
          id: 'large',
          label: {
            en: 'When it touches several files',
            fr: 'Quand il touche plusieurs fichiers',
          },
          lines: [
            'Before a change that touches several files, write a short plan (files to change, approach, how it will be checked) and wait for approval.',
          ],
        },
        {
          id: 'never',
          noAutomaticSuggestion: true,
          label: {
            en: 'Never: it gets on with it',
            fr: 'Jamais : il s’y met directement',
          },
          lines: ['Do not stop to write a plan; explain the approach when handing back.'],
        },
      ],
    },
    {
      slot: 'workflow.autonomy',
      section: 'Workflow',
      label: {
        en: 'The assistant asks me before a structural decision rather than choosing alone.',
        fr: "L'assistant me pose une question avant une décision structurante plutôt que de choisir seul.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Ask before any structural decision (new dependency, new pattern, data model or public API change).',
          ],
        },
        {
          // The one rule that also makes Codex start read-only (`targets/codex.ts`).
          id: 'ask-before-writing',
          lines: [
            'Ask before writing to any file, and before any structural decision (new dependency, new pattern, data model or public API change).',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Make structural decisions yourself when needed, and explain them when handing back.',
          ],
        },
      ],
    },
    {
      slot: 'tooling.package-manager',
      section: 'Tooling',
      label: {
        en: 'Package manager:',
        fr: 'Gestionnaire de paquets :',
      },
      pick: 'one',
      rules: [
        {
          id: 'pnpm',
          label: {
            en: 'pnpm',
            fr: 'pnpm',
          },
          lines: [],
        },
        {
          id: 'npm',
          label: {
            en: 'npm',
            fr: 'npm',
          },
          lines: [],
        },
        {
          id: 'yarn',
          label: {
            en: 'Yarn',
            fr: 'Yarn',
          },
          lines: [],
        },
        {
          id: 'bun',
          label: {
            en: 'Bun',
            fr: 'Bun',
          },
          lines: [],
        },
      ],
      lines: ['Use {value} for every install and script; never another package manager.'],
    },
    {
      slot: 'tooling.checks',
      section: 'Tooling',
      label: {
        en: 'Commands to run before handing back (lint, types, tests):',
        fr: 'Commandes à lancer avant de rendre la main (lint, types, tests) :',
      },
      pick: 'one',
      rules: [
        {
          id: 'run',
          input: true,
          lines: ['Before handing back, run: {value}.'],
        },
      ],
    },
  ],
}
