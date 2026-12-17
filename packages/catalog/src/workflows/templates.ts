import { presetRole, ROLE_PRESETS } from '../roles/presets/index.ts'
import type { Role } from '../roles/role.ts'
import type { Localized } from '../schemas.ts'
import {
  WORKFLOW_LIMITS,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowOutput,
} from './workflow.ts'

/**
 * A ready-made workflow, copied into a configuration that starts from it. One that follows a known
 * method is written in our own words from its documentation, read at `source.url` on
 * `source.verifiedOn`: read it again before changing its steps. It is "inspired by" that method,
 * never the method's own product, and no text may suggest that its authors endorse it.
 */
export type WorkflowTemplate = {
  slug: string
  label: Localized
  /** When to use it. */
  hint: Localized
  source: { name: string; url: string; verifiedOn: string } | null
  /** The roles its steps name are ready-made ones; its command gates get the repository's check. */
  workflow: Workflow
}

const VERIFIED_ON = '2026-12-16'

/** One column a node, left to right. */
const COLUMN = 320

/** A step, or a check followed by the step its failure goes back to. */
type Part =
  | { step: string; role?: string; instruction: string }
  | { tests: string; back: string }
  | { ask: string; name: string; back: string }

const nameOf = (part: Part) => ('step' in part ? part.step : 'ask' in part ? part.name : part.tests)
const idOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Draws parts one after the other, between what starts the work and what it hands back. */
function template(
  { slug, label, hint, source }: Omit<WorkflowTemplate, 'workflow'>,
  { trigger, parts, outcome }: { trigger: string; parts: readonly Part[]; outcome: string },
): WorkflowTemplate {
  const at = (column: number) => ({ x: column * COLUMN, y: 0 })
  const ids = ['start', ...parts.map((part) => idOf(nameOf(part))), 'end']
  const nodes: WorkflowNode[] = [
    { id: 'start', kind: 'start', name: 'Start', position: at(0), trigger, tool: null },
    ...parts.map((part, index): WorkflowNode => {
      const base = { id: idOf(nameOf(part)), name: nameOf(part), position: at(index + 1) }
      if ('step' in part) {
        const { instruction, role = null } = part
        return { ...base, kind: 'step', instruction, role, team: null, tools: [] }
      }
      return {
        ...base,
        kind: 'gate',
        check:
          'ask' in part
            ? { kind: 'approval', question: part.ask }
            : { kind: 'command', command: '' },
        maxRounds: WORKFLOW_LIMITS.defaultRounds,
      }
    }),
    { id: 'end', kind: 'end', name: 'End', position: at(parts.length + 1), outcome },
  ]
  const link = (source: string, output: WorkflowOutput, target: string): WorkflowEdge => ({
    id: `${source}-${output}`,
    source,
    output,
    target,
  })
  const edges = [
    link('start', 'next', ids[1] ?? 'end'),
    ...parts.flatMap((part, index) => {
      const from = idOf(nameOf(part))
      const next = ids[index + 2] ?? 'end'
      return 'step' in part
        ? [link(from, 'next', next)]
        : [link(from, 'pass', next), link(from, 'fail', idOf(part.back))]
    }),
  ]
  const graph = { nodes, edges, notes: [], groups: [] }
  return {
    slug,
    label,
    hint,
    source,
    workflow: { slug, name: label.en, description: hint.en, graph },
  }
}

const method = (name: string, url: string) => ({ name, url, verifiedOn: VERIFIED_ON })
const inspiredBy = (en: string, fr: string): Localized => ({
  en: `Inspired by ${en}`,
  fr: `Inspiré ${fr}`,
})

const ARCHITECT = 'software-architect'
const DEVELOPER = 'senior-developer'
const REVIEWER = 'code-reviewer'
const PRODUCT = 'product-manager'

const BRANCH =
  'Create the branch, or the worktree, this work happens in, and do every later step from there.'
const PLAN =
  'Read the request and the code it touches. Write in `docs/plans/` what will change, where, in which order, and how it will be checked. Change no other file.'
const BUILD = 'Carry out what was agreed, and nothing more. Add or change the tests that prove it.'
const REVIEW =
  'Read the whole change against what was agreed. List what is wrong or missing, each with its file and line. Fix nothing.'
const SHIP =
  'Push the branch, open a pull request linked to the ticket, and say in the ticket what was done.'
const BRAINSTORM =
  'Ask the person questions, one at a time, until you can say what they want and why. Then write the design in `docs/specs/`.'

const planStep: Part = { step: 'Plan', role: ARCHITECT, instruction: PLAN }
const reviewStep: Part = { step: 'Review', role: REVIEWER, instruction: REVIEW }
const pullRequest: Part = { step: 'Open the pull request', instruction: SHIP }
const planApproval = (back: string): Part => ({
  ask: 'Is this plan right?',
  name: 'Plan approved',
  back,
})
const reviewApproval = (back: string): Part => ({
  ask: 'Is the review settled?',
  name: 'Review settled',
  back,
})

export const WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  template(
    {
      slug: 'feature',
      label: { en: 'Feature', fr: 'Nouvelle fonctionnalité' },
      hint: {
        en: 'Use for a new feature or a change in behaviour.',
        fr: 'Pour une nouvelle fonctionnalité ou un changement de comportement.',
      },
      source: null,
    },
    {
      trigger: 'A ticket asks for a feature or a change in behaviour.',
      parts: [
        { step: 'Prepare', instruction: BRANCH },
        planStep,
        planApproval('Plan'),
        { step: 'Code', role: DEVELOPER, instruction: BUILD },
        { tests: 'Tests', back: 'Code' },
        reviewStep,
        { ask: 'Is the change ready for a pull request?', name: 'Change approved', back: 'Code' },
        pullRequest,
      ],
      outcome: 'A pull request linked to its ticket.',
    },
  ),
  template(
    {
      slug: 'bug-fix',
      label: { en: 'Bug fix', fr: 'Correction de bug' },
      hint: {
        en: 'Use when something that exists is broken.',
        fr: 'Quand quelque chose qui existe ne marche plus.',
      },
      source: null,
    },
    {
      trigger: 'A ticket or a person reports a bug.',
      parts: [
        { step: 'Prepare', instruction: BRANCH },
        {
          step: 'Reproduce',
          role: DEVELOPER,
          instruction:
            'Find the smallest way to make the bug happen, and write a test that fails because of it.',
        },
        {
          step: 'Fix',
          role: DEVELOPER,
          instruction: 'Fix the cause, not the symptom, until that test passes.',
        },
        { tests: 'Tests', back: 'Fix' },
        pullRequest,
      ],
      outcome: 'A pull request with the fix and its test.',
    },
  ),
  template(
    {
      slug: 'test-first',
      label: { en: 'Test first', fr: 'Les tests d’abord' },
      hint: {
        en: 'Use for a small change whose result can be stated as a test.',
        fr: 'Pour un petit changement dont le résultat peut s’écrire comme un test.',
      },
      source: null,
    },
    {
      trigger: 'A small change is asked for.',
      parts: [
        {
          step: 'Failing test',
          instruction:
            'Write one test that states the expected result, run it, and see it fail for the right reason.',
        },
        { step: 'Make it pass', instruction: 'Write the least code that makes the test pass.' },
        { tests: 'Tests', back: 'Make it pass' },
        {
          step: 'Refactor',
          instruction: 'Clean up what was just written, without changing what it does.',
        },
        { tests: 'Tests again', back: 'Refactor' },
      ],
      outcome: 'The change and its test.',
    },
  ),
  template(
    {
      slug: 'bmad',
      label: inspiredBy('the BMad Method', 'de la BMad Method'),
      hint: {
        en: 'Use for a product or a large feature, built one story at a time with specialist agents.',
        fr: 'Pour un produit ou une grande fonctionnalité, construits user story par user story avec des agents spécialisés.',
      },
      source: method('BMad Method', 'https://docs.bmad-method.org/start/how-bmad-works/'),
    },
    {
      trigger: 'A product or a large feature is asked for.',
      parts: [
        {
          step: 'Clarify',
          role: PRODUCT,
          instruction:
            'Find out what should be true at the end, what must not change, and what is out of scope. Say so if the idea is not worth building.',
        },
        {
          step: 'Requirements',
          role: PRODUCT,
          instruction: 'Write the requirements in `docs/specs/`, each one checkable.',
        },
        {
          step: 'UX and architecture',
          role: ARCHITECT,
          instruction:
            'Decide how people will use it and how it is built, and write each decision with its reason next to the requirements.',
        },
        {
          step: 'Stories',
          role: 'product-sprint-prioritizer',
          instruction:
            'Cut the work into stories that each deliver something, in order, each with its acceptance criteria.',
        },
        { ask: 'Are these the right stories?', name: 'Stories approved', back: 'Stories' },
        {
          step: 'Build the story',
          role: DEVELOPER,
          instruction: 'Build the first story that is not done, and only that one, with its tests.',
        },
        { tests: 'Tests', back: 'Build the story' },
        reviewStep,
        { ask: 'Is this story done?', name: 'Story done', back: 'Build the story' },
        {
          step: 'Retrospective',
          role: 'project-manager-senior',
          instruction: 'Write what went well, what did not, and what changes in the stories left.',
        },
      ],
      outcome: 'One story done, and the stories left in order.',
    },
  ),
  template(
    {
      slug: 'spec-kit',
      label: inspiredBy('Spec Kit', 'de Spec Kit'),
      hint: {
        en: 'Use for a feature that needs a written specification first.',
        fr: 'Pour une fonctionnalité qui a d’abord besoin d’une spécification écrite.',
      },
      source: method('Spec Kit', 'https://github.com/github/spec-kit'),
    },
    {
      trigger: 'A feature is asked for.',
      parts: [
        {
          step: 'Principles',
          instruction:
            "Read the project's principles in AGENTS.md. Where one this work needs is missing, ask the person.",
        },
        {
          step: 'Specify',
          role: PRODUCT,
          instruction: 'Write in `docs/specs/` what is needed and why. Leave the technology out.',
        },
        {
          step: 'Clarify',
          role: PRODUCT,
          instruction:
            'List what the specification leaves open, ask the person, and write the answers into it.',
        },
        {
          ask: 'Does the specification say what you want?',
          name: 'Specification approved',
          back: 'Specify',
        },
        planStep,
        {
          step: 'Tasks',
          instruction: 'Cut the plan into small tasks, in order, each one checkable.',
        },
        {
          step: 'Analyze',
          role: REVIEWER,
          instruction:
            'Compare the specification, the plan and the tasks. List every gap and contradiction, and settle them before any code.',
        },
        { step: 'Implement', role: DEVELOPER, instruction: BUILD },
        { tests: 'Tests', back: 'Implement' },
        {
          step: 'Converge',
          role: REVIEWER,
          instruction:
            'Compare the code with the specification. List what is missing or different.',
        },
        {
          ask: 'Does the code match the specification?',
          name: 'Specification met',
          back: 'Implement',
        },
      ],
      outcome: 'Code that matches its specification.',
    },
  ),
  template(
    {
      slug: 'openspec',
      label: inspiredBy('OpenSpec', 'd’OpenSpec'),
      hint: {
        en: 'Use to change code that already exists, with a short proposal first.',
        fr: 'Pour modifier du code existant, en commençant par une courte proposition.',
      },
      source: method('OpenSpec', 'https://github.com/Fission-AI/OpenSpec'),
    },
    {
      trigger: 'A change to existing code is asked for.',
      parts: [
        {
          step: 'Explore',
          instruction:
            'Read the code the change touches, weigh the options, and say which one you would take.',
        },
        {
          step: 'Propose',
          instruction:
            'Write in `docs/changes/` why the change is needed, what it changes, how, and the list of tasks.',
        },
        { ask: 'Do you agree with this proposal?', name: 'Proposal approved', back: 'Propose' },
        { step: 'Apply', role: DEVELOPER, instruction: BUILD },
        { tests: 'Tests', back: 'Apply' },
        {
          step: 'Archive',
          instruction:
            "Bring the project's specifications up to date with what was built, and move the proposal to `docs/changes/archive/`.",
        },
      ],
      outcome: 'The change built and its specifications up to date.',
    },
  ),
  template(
    {
      slug: 'superpowers',
      label: inspiredBy('Superpowers', 'de Superpowers'),
      hint: {
        en: 'Use when the idea is still vague and has to be discussed before it is built.',
        fr: 'Quand l’idée est encore vague et doit être discutée avant d’être construite.',
      },
      source: method('Superpowers', 'https://github.com/obra/superpowers'),
    },
    {
      trigger: 'Someone has an idea to build.',
      parts: [
        { step: 'Brainstorm', instruction: BRAINSTORM },
        { ask: 'Is this the design you want?', name: 'Design approved', back: 'Brainstorm' },
        { step: 'Write the plan', instruction: PLAN },
        planApproval('Write the plan'),
        { step: 'Set up a worktree', instruction: BRANCH },
        {
          step: 'Build test first',
          role: DEVELOPER,
          instruction:
            "Take the plan's tasks one by one: write a failing test, then the least code that makes it pass, then commit.",
        },
        { tests: 'Tests', back: 'Build test first' },
        reviewStep,
        reviewApproval('Build test first'),
        { step: 'Finish the branch', instruction: SHIP },
      ],
      outcome: 'A branch ready to merge.',
    },
  ),
  template(
    {
      slug: 'gsd',
      label: inspiredBy('GSD Core', 'de GSD Core'),
      hint: {
        en: 'Use for long work cut into phases, one phase at a time.',
        fr: 'Pour un long travail découpé en phases, une phase à la fois.',
      },
      source: method('GSD Core', 'https://github.com/open-gsd/gsd-core'),
    },
    {
      trigger: 'A project has a phase left to build.',
      parts: [
        {
          step: 'Discuss',
          instruction:
            'Pick the next phase and settle with the person the decisions it depends on.',
        },
        planStep,
        { step: 'Execute', role: DEVELOPER, instruction: BUILD },
        { tests: 'Tests', back: 'Execute' },
        {
          step: 'Verify',
          role: 'testing-reality-checker',
          instruction:
            'Use what was built as its user would. Report what does not work, with the steps to see it.',
        },
        { ask: 'Does it do what you asked?', name: 'Phase accepted', back: 'Plan' },
        { step: 'Ship', instruction: SHIP },
      ],
      outcome: 'A pull request for the phase.',
    },
  ),
  template(
    {
      slug: 'compound',
      label: inspiredBy('Compound Engineering', 'de Compound Engineering'),
      hint: {
        en: 'Use when what is learned on the way should serve the next change.',
        fr: 'Quand ce qu’on apprend en chemin doit servir au changement suivant.',
      },
      source: method(
        'Compound Engineering',
        'https://github.com/EveryInc/compound-engineering-plugin',
      ),
    },
    {
      trigger: 'A change is asked for.',
      parts: [
        { step: 'Brainstorm', instruction: BRAINSTORM },
        planStep,
        planApproval('Plan'),
        { step: 'Work', role: DEVELOPER, instruction: BUILD },
        { tests: 'Tests', back: 'Work' },
        reviewStep,
        reviewApproval('Work'),
        pullRequest,
        {
          step: 'Write down what was learned',
          instruction:
            'Write in `docs/solutions/` the problem, what solved it and what to do next time, so that the next plan can use it.',
        },
      ],
      outcome: 'A pull request, and what was learned written down.',
    },
  ),
]

/**
 * What a template adds to a configuration: its workflow, whose command checks run the last of the
 * repository's checks (the tests, by convention; none leaves them to fill in), and the ready-made
 * roles its steps name, each once.
 */
export function templateWorkflow(
  { workflow }: WorkflowTemplate,
  checks: readonly string[],
): { workflow: Workflow; roles: Role[] } {
  const command = checks.at(-1) ?? ''
  const nodes = workflow.graph.nodes.map(
    (node): WorkflowNode =>
      node.kind === 'gate' && node.check.kind === 'command'
        ? { ...node, check: { kind: 'command', command } }
        : node,
  )
  const named = new Set(
    nodes.flatMap((node) => (node.kind === 'step' && node.role ? node.role : [])),
  )
  return {
    workflow: { ...workflow, graph: { ...workflow.graph, nodes } },
    roles: [...named].flatMap((slug) => {
      const preset = ROLE_PRESETS.find((item) => item.slug === slug)
      return preset ? [presetRole(preset, checks)] : []
    }),
  }
}
