import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { codePatternProblem } from '@coreloom-uml/codemap'
import type { ArchitectureModel, ModelElement as ModelElementSpec } from '@coreloom-uml/uml'
import { projectCodeLinks } from '#app/model/services/element-code-links'
import { projectElements, projectRelations } from '#app/model/services/model-rows'
import { createModel, MODEL_ELEMENTS_FULL } from '#app/model/services/model-writes'
import type Project from '#app/projects/models/project'
import type { ProjectBundle } from '#app/transfers/validators/transfers-input'

/*
 * A project's architecture model in an export file (`model` of a project, absent while
 * `architecture-model` is off for the caller): exported as its rows, each element named by its id
 * as a `ref`, and imported through `model-writes.ts` in the import's transaction.
 */

export type ModelBundle = NonNullable<ProjectBundle['model']>

/** The `codeLinks` of an owner among `rows`, by its id; no such key for one without any. */
export function linksBy<Row, Link>(
  rows: readonly Row[],
  ownerOf: (row: Row) => number,
  linkOf: (row: Row) => Link,
): (owner: number) => { codeLinks?: Link[] } {
  const byOwner = new Map<number, Link[]>()
  for (const row of rows) {
    const own = byOwner.get(ownerOf(row))
    if (own) own.push(linkOf(row))
    else byOwner.set(ownerOf(row), [linkOf(row)])
  }
  return (owner) => {
    const codeLinks = byOwner.get(owner)
    return codeLinks ? { codeLinks } : {}
  }
}

/**
 * The model of a project as the file holds it, its links to code included `withCodeLinks`;
 * undefined for a project without one.
 */
export async function exportModel(
  projectId: number,
  { withCodeLinks }: { withCodeLinks: boolean },
): Promise<ModelBundle | undefined> {
  const elements = await projectElements(projectId)
  const relations = await projectRelations(projectId)
  if (elements.length === 0 && relations.length === 0) return undefined
  const codeLinks = linksBy(
    withCodeLinks ? await projectCodeLinks(projectId) : [],
    (link) => link.owner,
    (link) => link.pattern,
  )
  return {
    elements: elements.map((element) => ({
      ref: element.id,
      key: element.key,
      kind: element.kind,
      parentRef: element.parentId,
      label: element.label,
      description: element.description,
      technology: element.technology,
      external: element.external,
      shape: element.shape,
      status: element.status,
      owner: element.owner,
      tags: element.tags,
      links: element.links,
      ...codeLinks(element.id),
    })),
    relations: relations.map((relation) => ({
      fromRef: relation.fromId,
      toRef: relation.toId,
      label: relation.label,
      technology: relation.technology,
      interaction: relation.interaction,
    })),
  }
}

/**
 * A model kept by key (a milestone's) in the form of a project's `model`: each element numbered
 * from 1 in its order as its `ref`.
 */
export function bundleOfModel(model: ArchitectureModel): ModelBundle {
  const refOf = new Map(model.elements.map((element, index) => [element.key, index + 1]))
  return {
    elements: model.elements.map((element, index) => ({
      ref: index + 1,
      key: element.key,
      kind: element.kind,
      parentRef: element.parentKey === undefined ? null : (refOf.get(element.parentKey) ?? null),
      label: element.label,
      description: element.description ?? null,
      technology: element.technology ?? null,
      external: element.external ?? false,
      shape: element.shape ?? null,
      status: element.status,
      owner: element.owner ?? null,
      tags: element.tags,
      links: element.links,
    })),
    relations: model.relations.flatMap((relation) => {
      const fromRef = refOf.get(relation.fromKey)
      const toRef = refOf.get(relation.toKey)
      if (fromRef === undefined || toRef === undefined) return []
      return [
        {
          fromRef,
          toRef,
          label: relation.label,
          technology: relation.technology ?? null,
          interaction: relation.interaction ?? null,
        },
      ]
    }),
  }
}

/** The file's model with its parents and relation ends by key, or why it does not hold. */
export function modelOf(bundle: ModelBundle): ArchitectureModel | string {
  const keyOf = new Map<number, string>()
  for (const element of bundle.elements) {
    if (keyOf.has(element.ref)) return `two elements of its architecture model are ${element.ref}.`
    keyOf.set(element.ref, element.key)
  }
  const elements: ModelElementSpec[] = []
  for (const { ref: _ref, parentRef, ...element } of bundle.elements) {
    const parentKey = parentRef === null ? undefined : keyOf.get(parentRef)
    if (parentRef !== null && parentKey === undefined)
      return `the element ${element.key} names a parent not in the file.`
    elements.push({
      key: element.key,
      kind: element.kind,
      label: element.label,
      status: element.status ?? 'current',
      tags: element.tags ?? [],
      links: element.links ?? [],
      ...(parentKey === undefined ? {} : { parentKey }),
      ...(element.description ? { description: element.description } : {}),
      ...(element.technology ? { technology: element.technology } : {}),
      ...(element.external ? { external: true } : {}),
      ...(element.shape ? { shape: element.shape } : {}),
      ...(element.owner ? { owner: element.owner } : {}),
    })
  }
  const relations: ArchitectureModel['relations'] = []
  for (const relation of bundle.relations) {
    const fromKey = keyOf.get(relation.fromRef)
    const toKey = keyOf.get(relation.toRef)
    if (fromKey === undefined || toKey === undefined)
      return 'a relation names an element not in the file.'
    relations.push({
      fromKey,
      toKey,
      label: relation.label ?? '',
      ...(relation.technology ? { technology: relation.technology } : {}),
      ...(relation.interaction ? { interaction: relation.interaction } : {}),
    })
  }
  return { elements, relations }
}

/** Why the links to code of the file's model cannot be stored, or null. */
export function codeLinksProblem(bundle: ModelBundle): string | null {
  const held = new Set<string>()
  for (const { key, codeLinks = [] } of bundle.elements) {
    for (const pattern of codeLinks) {
      const problem = codePatternProblem(pattern)
      if (problem) return `the element ${key}: ${problem}`
      if (held.has(pattern)) return `two links of its architecture model name ${pattern}.`
      held.add(pattern)
    }
  }
  return null
}

/**
 * Creates the file's model in a new project, through `createModel`: the new id of each element
 * by its `ref`, or why not (the import refuses the whole file then).
 */
export async function importModel(
  project: Project,
  bundle: ModelBundle,
  trx: TransactionClientContract,
): Promise<Map<number, number> | string> {
  const model = modelOf(bundle)
  if (typeof model === 'string') return model
  const created = await createModel(project, model, trx)
  if (created.ok) {
    const ids = new Map<number, number>()
    for (const { ref, key } of bundle.elements) {
      const element = created.value.get(key)
      if (element) ids.set(ref, element.id)
    }
    return ids
  }
  if (created.reason === 'invalid')
    return `its architecture model is not valid: ${created.problems[0]?.message ?? 'unreadable'}`
  if (created.reason === 'full') return MODEL_ELEMENTS_FULL.error.message
  return 'its project is gone.'
}

/** How many rows of the file's model an import leaves out. */
export const modelRows = (bundle: ModelBundle | undefined) =>
  bundle ? bundle.elements.length + bundle.relations.length : 0
