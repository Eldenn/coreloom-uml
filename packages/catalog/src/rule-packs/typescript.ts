import type { RulePack } from '../schemas.ts'

/**
 * TypeScript, front end and back end alike: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const typescript: RulePack = {
  id: 'typescript',
  title: {
    en: 'TypeScript',
    fr: 'TypeScript',
  },
  description: {
    en: 'How TypeScript is written in your project, front end and back end alike: strictness, `any` and assertions, states, enums, exports and imports.',
    fr: 'Comment le TypeScript s’écrit dans votre projet, côté front comme côté back : rigueur, `any` et assertions, états, enums, exports et imports.',
  },
  sections: ['TypeScript'],
  groups: [
    {
      slot: 'typescript.any',
      section: 'TypeScript',
      label: {
        en: 'I forbid `any` and type explicitly, even if it means writing more code.',
        fr: "J'interdis `any` et je type explicitement, quitte à écrire plus de code.",
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: ['Never use `any`; prefer `unknown` with narrowing or an explicit type.'],
        },
        {
          id: 'disagree',
          lines: [
            '`any` is acceptable at integration boundaries when typing costs more than it brings; keep it local.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.strict',
      section: 'TypeScript',
      label: {
        en: 'The project enables `strict: true`:',
        fr: 'Le projet active `strict: true` :',
      },
      pick: 'one',
      rules: [
        {
          id: 'all',
          label: {
            en: 'Everywhere',
            fr: 'Partout',
          },
          lines: [
            'The code base is TypeScript `strict`: never loosen compiler options or silence errors with `@ts-ignore`.',
          ],
        },
        {
          id: 'partial',
          label: {
            en: 'In part of the code',
            fr: 'Sur une partie du code',
          },
          lines: [
            'Strict TypeScript is being adopted: write new and touched code so that it passes `strict`.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Not at all',
            fr: 'Pas du tout',
          },
          lines: [
            'TypeScript runs without `strict`: do not turn it on as a side effect of another change.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.state-modeling',
      section: 'TypeScript',
      label: {
        en: 'A value with several states is a discriminated union, not an object of optional fields and booleans.',
        fr: 'Une valeur à plusieurs états est une union discriminée, pas un objet de champs optionnels et de booléens.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Model a value with several states as a discriminated union on a literal field such as `status`, so that a field exists only in the state that has it; narrow on that field, check exhaustiveness with `never`, and never use `as` or `!` to reach a field.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Keep the object shapes the code base uses, with optional fields and flags; do not rewrite them into discriminated unions unasked.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.assertions',
      section: 'TypeScript',
      label: {
        en: 'Type assertions (`as`) and non-null assertions (`!`):',
        fr: 'Assertions de type (`as`) et de non-nullité (`!`) :',
      },
      pick: 'one',
      rules: [
        {
          id: 'forbid',
          label: {
            en: 'Never: narrow the type instead',
            fr: 'Jamais : on affine le type à la place',
          },
          lines: [
            'Do not write `as` or a non-null `!` to silence the compiler: narrow the value with a check, a type guard or a parse; `as const` stays allowed.',
          ],
        },
        {
          id: 'justified',
          label: {
            en: 'Only where a check cannot express it, with a comment',
            fr: 'Seulement là où un contrôle ne peut pas l’exprimer, avec un commentaire',
          },
          lines: [
            'Use `as` or a non-null `!` only where no check can express what you know, and say why in a comment next to it.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.enums',
      section: 'TypeScript',
      label: {
        en: 'A fixed set of values is written as:',
        fr: 'Un ensemble fixe de valeurs s’écrit comme :',
      },
      pick: 'one',
      rules: [
        {
          id: 'union',
          label: {
            en: 'A union of string literals',
            fr: 'Une union de littéraux',
          },
          lines: [
            'Write a fixed set of values as a union of string literals; do not add a TypeScript `enum`.',
          ],
        },
        {
          id: 'as-const',
          label: {
            en: 'An `as const` object and the union of its values',
            fr: 'Un objet `as const` et l’union de ses valeurs',
          },
          lines: [
            'Write a fixed set of values as an `as const` object with a type of the same name for its values; do not add a TypeScript `enum`.',
          ],
        },
        {
          id: 'enum',
          label: {
            en: 'A TypeScript `enum`',
            fr: 'Un `enum` TypeScript',
          },
          lines: ['Write a fixed set of values as a string `enum`, never a numeric one.'],
        },
      ],
    },
    {
      slot: 'typescript.type-or-interface',
      section: 'TypeScript',
      label: {
        en: 'An object shape is declared with:',
        fr: 'Une forme d’objet se déclare avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'type',
          label: {
            en: '`type`',
            fr: '`type`',
          },
          lines: ['Declare object shapes with `type`; keep `interface` for declaration merging.'],
        },
        {
          id: 'interface',
          label: {
            en: '`interface`',
            fr: '`interface`',
          },
          lines: [
            'Declare object shapes with `interface`; keep `type` for unions, mapped and other computed types.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.exports',
      section: 'TypeScript',
      label: {
        en: 'Modules export:',
        fr: 'Les modules exportent :',
      },
      pick: 'one',
      rules: [
        {
          id: 'named',
          label: {
            en: 'Named exports only',
            fr: 'Des exports nommés uniquement',
          },
          lines: [
            'Use named exports only; add a default export only where a framework requires one.',
          ],
        },
        {
          id: 'default',
          label: {
            en: 'One default export per file',
            fr: 'Un export par défaut par fichier',
          },
          lines: ['Give each file one default export named after the file.'],
        },
      ],
    },
    {
      slot: 'typescript.return-types',
      section: 'TypeScript',
      label: {
        en: 'Exported functions state their return type.',
        fr: 'Les fonctions exportées déclarent leur type de retour.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Write the return type of every exported function; let the compiler infer it inside a module.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Let the compiler infer return types; write one only where inference gives a wider type than meant.',
          ],
        },
      ],
    },
    {
      slot: 'typescript.type-imports',
      section: 'TypeScript',
      label: {
        en: 'A type is imported with `import type`.',
        fr: 'Un type s’importe avec `import type`.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Import what is only used as a type with `import type` (or an inline `type` modifier), so it is erased from the output.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: ['Import types like any other binding; do not add `import type` by hand.'],
        },
      ],
    },
  ],
}
