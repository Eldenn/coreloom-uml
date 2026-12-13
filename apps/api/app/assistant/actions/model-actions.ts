import { createHash } from 'node:crypto'
import { AssistantToolKind } from '@coreloom-uml/llm'
import {
  isModelKey,
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_KINDS,
  MODEL_ELEMENT_SHAPES,
  MODEL_ELEMENT_STATUSES,
  MODEL_LIMITS,
  type ModelProblem,
} from '@coreloom-uml/uml'
import { z } from 'zod'
import {
  type ActionApplied,
  ASSISTANT_READ_LIST_MAX,
  type AssistantAction,
  idInput,
  NOT_FOUND_SENTENCE,
  readAction,
  TARGET_NOT_FOUND,
  writeAction,
} from '#app/assistant/actions/action'
import { ActionFailure, AssistantTargetKind } from '#app/assistant/constants/assistant'
import ModelElement from '#app/model/models/model-element'
import { modelEnabled } from '#app/model/services/model-flag'
import { compactModel, elementByKey } from '#app/model/services/model-reads'
import {
  createElement,
  type ElementChanges,
  MODEL_ELEMENTS_FULL,
  type ModelWriteResult,
  updateElement,
} from '#app/model/services/model-writes'
import { findOwnedProject } from '#app/projects/services/owned-project'
import type User from '#app/users/models/user'

/*
 * A project's architecture model (`app/model/`), offered only while its routes answer. The model
 * proposes; the owner's accept writes through `model-writes.ts`, the routes' own service.
 * Deleting an element and changing its key stay on its sheet in the Model tab: both rewrite the
 * views that draw it.
 */

const available = (user: User) => modelEnabled(user)

const text = (max: number) => z.string().trim().max(max)
const keyInput = () =>
  z.string().trim().min(1).max(MODEL_LIMITS.keyLength).describe('An element key of the model')
/** An optional text: `null` clears it. */
const clearable = (max: number) => text(max).nullable().optional()

const elementFields = {
  label: text(MODEL_LIMITS.labelLength).min(1),
  description: clearable(MODEL_LIMITS.descriptionLength),
  technology: clearable(MODEL_LIMITS.technologyLength),
  external: z.boolean().optional().describe('Outside the scope: another team, a customer'),
  shape: z.enum(MODEL_ELEMENT_SHAPES).nullable().optional(),
  status: z.enum(MODEL_ELEMENT_STATUSES).optional(),
}

const elementTarget = z.object({ projectId: idInput(), key: keyInput() })

/** An element of an owned project's model by its key, or null. */
async function findElement(projectId: number, key: string, user: User) {
  const project = await findOwnedProject(projectId, user)
  if (!project) return null
  const element = await ModelElement.query()
    .where('projectId', project.id)
    .where('key', key)
    .first()
  return element ? { project, element } : null
}

/** A short digest of the element as stored, so a card on an element edited since is stale. */
function fingerprint(element: ModelElement): string {
  const { key, kind, parentId, label, description, technology, external, shape, status } = element
  const { owner, tags, links } = element
  const value = [key, kind, parentId, label, description, technology, external, shape, status]
  return createHash('sha256')
    .update(JSON.stringify([...value, owner, tags, links]))
    .digest('hex')
    .slice(0, 16)
}

async function elementFingerprint({ projectId, key }: z.output<typeof elementTarget>, user: User) {
  const found = await findElement(projectId, key, user)
  return found ? fingerprint(found.element) : null
}

async function elementSubject({ projectId, key }: z.output<typeof elementTarget>, user: User) {
  const found = await findElement(projectId, key, user)
  return found ? `${found.element.label} (${found.element.key})` : TARGET_NOT_FOUND
}

/** Why `parentKey` cannot hold an element of `kind`, read from the registry alone. */
function parentKindProblem(kind: string, parentKind: string): string | null {
  const rule = MODEL_ELEMENT_KINDS[kind as keyof typeof MODEL_ELEMENT_KINDS]
  if (!rule) return null
  return (rule.parentKinds as readonly string[]).includes(parentKind)
    ? null
    : `A ${kind} cannot be inside a ${parentKind}.`
}

const firstProblem = (problems: readonly ModelProblem[]) =>
  problems[0]?.message ?? 'This change would break the model.'

/** What a write of `model-writes.ts` answered, as an action's outcome. */
function applied(result: ModelWriteResult<unknown>, projectId: number): ActionApplied {
  if (result.ok) return { kind: AssistantTargetKind.Project, id: projectId }
  if (result.reason === 'invalid')
    return { failure: ActionFailure.Invalid, message: firstProblem(result.problems) }
  if (result.reason === 'full')
    return { failure: ActionFailure.Conflict, message: MODEL_ELEMENTS_FULL.error.message }
  return { failure: ActionFailure.NotFound }
}

const createInput = z.object({
  projectId: idInput(),
  key: keyInput().describe(
    'Its key: a letter or _, then letters, digits or _. It is the id the views use for it: reuse a key read_model lists rather than making a new one for the same thing',
  ),
  kind: z.enum(MODEL_ELEMENT_KIND_LIST),
  parentKey: keyInput()
    .optional()
    .describe('The system of a container, the container of a component'),
  ...elementFields,
})

const updateInput = elementTarget.extend({
  label: elementFields.label.optional(),
  description: elementFields.description,
  technology: elementFields.technology,
  external: elementFields.external,
  shape: elementFields.shape,
  status: elementFields.status,
})

const moveInput = elementTarget.extend({
  parentKey: keyInput()
    .nullable()
    .describe(
      'The key of its new parent (a system for a container, a container for a component); null for none',
    ),
})

/** The changes an update names, as `updateElement` takes them. */
function changesOf(input: z.output<typeof updateInput>): ElementChanges {
  const { projectId: _project, key: _key, ...changes } = input
  return Object.fromEntries(
    Object.entries(changes).filter(([, value]) => value !== undefined),
  ) as ElementChanges
}

export const MODEL_ACTIONS: readonly AssistantAction[] = [
  readAction({
    name: 'read_model',
    description: `Reads the architecture model of one of the owner's projects: the people, systems, containers and components its C4 views and sequence diagrams show, each once by its key (the id the views use), as a tree with the relations between them (those implied by inner ones marked implied), at most ${String(ASSISTANT_READ_LIST_MAX)} of each. With key, one element in full: its attributes, relations and the views that draw it. Read it before proposing an element, so none is created twice.`,
    input: z.object({
      projectId: idInput(),
      key: keyInput().optional().describe('An element to read in full'),
      under: keyInput().optional().describe('Only this element and what it holds'),
    }),
    kind: AssistantToolKind.Read,
    available,
    async read({ projectId, key, under }, user) {
      const project = await findOwnedProject(projectId, user)
      if (!project) return { error: NOT_FOUND_SENTENCE }
      if (key !== undefined)
        return (await elementByKey(project, key, user)) ?? { error: NOT_FOUND_SENTENCE }
      const model = await compactModel(project.id, {
        ...(under === undefined ? {} : { under }),
        max: ASSISTANT_READ_LIST_MAX,
      })
      return model ?? { error: NOT_FOUND_SENTENCE }
    },
  }),
  writeAction({
    name: 'create_model_element',
    description:
      "Proposes to add an element (a person, a system, a container or a component) to the architecture model of one of the owner's projects, without drawing it in any view.",
    input: createInput,
    kind: AssistantToolKind.Write,
    available,
    problem({ key, kind, parentKey }) {
      if (!isModelKey(key))
        return `${key} cannot be a key: a letter or _, then letters, digits or _, at most ${String(MODEL_LIMITS.keyLength)} characters, and not a reserved word.`
      if (parentKey !== undefined && MODEL_ELEMENT_KINDS[kind].parentKinds.length === 0)
        return `A ${kind} is never inside another element: leave parentKey out.`
      return null
    },
    async subject({ projectId }, user) {
      return (await findOwnedProject(projectId, user))?.name ?? TARGET_NOT_FOUND
    },
    async currentProblem({ projectId, key, kind, parentKey }, user) {
      if (await findElement(projectId, key, user))
        return `The model already has an element ${key}: update it instead.`
      if (parentKey === undefined) return null
      const parent = await findElement(projectId, parentKey, user)
      if (!parent) return `The model has no element ${parentKey}.`
      return parentKindProblem(kind, parent.element.kind)
    },
    async apply({ projectId, parentKey, ...fields }, user, client) {
      const project = await findOwnedProject(projectId, user)
      if (!project) return { failure: ActionFailure.NotFound }
      let parentId: number | null = null
      if (parentKey !== undefined) {
        const parent = await findElement(project.id, parentKey, user)
        if (!parent) return { failure: ActionFailure.Conflict, message: `No element ${parentKey}.` }
        parentId = parent.element.id
      }
      return applied(await createElement(project, { ...fields, parentId }, client), project.id)
    },
  }),
  writeAction({
    name: 'update_model_element',
    description:
      "Proposes to change an element of the architecture model of one of the owner's projects: its label, description, technology, whether it is external, its shape or its status (current, planned, deprecated). Every view that draws it shows the change. Its key and kind stay; to delete it or change its key, send the owner to its sheet in the project's Model tab.",
    input: updateInput,
    kind: AssistantToolKind.Write,
    available,
    subject: (input, user) => elementSubject(input, user),
    async currentProblem(input, user) {
      const found = await findElement(input.projectId, input.key, user)
      if (!found) return null
      const changes = changesOf(input)
      const current = found.element as unknown as Record<string, unknown>
      const same = Object.entries(changes).every(
        ([field, value]) => (current[field] ?? null) === (value === '' ? null : value),
      )
      return same ? `The element ${input.key} already reads like this.` : null
    },
    before: (input, user) => elementFingerprint(input, user),
    async apply(input, user, client) {
      const found = await findElement(input.projectId, input.key, user)
      if (!found) return { failure: ActionFailure.NotFound }
      const result = await updateElement(found.project, found.element.id, changesOf(input), client)
      return applied(result, found.project.id)
    },
  }),
  writeAction({
    name: 'move_model_element',
    description:
      "Proposes to move an element of the architecture model of one of the owner's projects under another one: a container into a system, a component into a container, or out of any (parentKey null). Every view that draws its new parent's frame shows it there.",
    input: moveInput,
    kind: AssistantToolKind.Write,
    available,
    subject: (input, user) => elementSubject(input, user),
    async currentProblem({ projectId, key, parentKey }, user) {
      const found = await findElement(projectId, key, user)
      if (!found) return null
      if (parentKey === null)
        return found.element.parentId === null ? `The element ${key} is in no other one.` : null
      const parent = await findElement(projectId, parentKey, user)
      if (!parent) return `The model has no element ${parentKey}.`
      if (found.element.parentId === parent.element.id)
        return `The element ${key} is already in ${parentKey}.`
      return parentKindProblem(found.element.kind, parent.element.kind)
    },
    before: (input, user) => elementFingerprint(input, user),
    async apply({ projectId, key, parentKey }, user, client) {
      const found = await findElement(projectId, key, user)
      if (!found) return { failure: ActionFailure.NotFound }
      let parentId: number | null = null
      if (parentKey !== null) {
        const parent = await findElement(projectId, parentKey, user)
        if (!parent) return { failure: ActionFailure.Conflict, message: `No element ${parentKey}.` }
        parentId = parent.element.id
      }
      const result = await updateElement(found.project, found.element.id, { parentId }, client)
      return applied(result, found.project.id)
    },
  }),
]
