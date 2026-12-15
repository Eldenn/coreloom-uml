// The coherence rules of the architecture model: `checkModel` returns one typed problem per
// broken rule, in an order that depends on the keys only, never on the order the rows came in.
import type { z } from 'zod'
import {
  type ArchitectureModel,
  compareRelations,
  compareText,
  describeRelation,
  MODEL_ELEMENT_KINDS,
  MODEL_KEY_PATTERN,
  MODEL_LIMITS,
  MODEL_RESERVED_KEYS,
  type ModelElement,
  type ModelKindRegistry,
  type ModelProblem,
  modelElementSchema,
  modelRelationSchema,
  relationId,
  relationRef,
} from './uml-model.ts'

function schemaProblems(
  issues: readonly z.core.$ZodIssue[],
  target: Pick<ModelProblem, 'key' | 'relation'>,
  what: string,
): ModelProblem[] {
  const out: ModelProblem[] = []
  for (const issue of issues) {
    const path = issue.path.join('.')
    const code = path === 'key' ? 'invalid_key' : 'invalid_value'
    if (code === 'invalid_key' && out.some((p) => p.code === code)) continue
    const message =
      code === 'invalid_key'
        ? `${what}: the key must match ${MODEL_KEY_PATTERN}, have at most ${MODEL_LIMITS.keyLength} characters and not be a reserved word (${MODEL_RESERVED_KEYS.join(', ')}).`
        : `${what}: ${path ? `${path}: ` : ''}${issue.message}`
    out.push({ code, severity: 'error', message, ...target })
  }
  return out
}

function isOwnAncestor(element: ModelElement, byKey: ReadonlyMap<string, ModelElement>): boolean {
  const seen = new Set<string>()
  let current = element.parentKey
  while (current !== undefined && !seen.has(current)) {
    if (current === element.key) return true
    seen.add(current)
    current = byKey.get(current)?.parentKey
  }
  return false
}

function elementProblems(
  element: ModelElement,
  byKey: ReadonlyMap<string, ModelElement>,
  kinds: ModelKindRegistry,
): ModelProblem[] {
  const what = `Element ${element.key}`
  const at = { key: element.key }
  const parsed = modelElementSchema.safeParse(element)
  const out = parsed.success ? [] : schemaProblems(parsed.error.issues, at, what)
  const rule = kinds[element.kind]
  if (!rule) return out
  if (element.parentKey === undefined) {
    if (rule.parentRequired)
      out.push({
        code: 'parent_required',
        severity: 'error',
        message: `${what}: a ${element.kind} needs a parent (${rule.parentKinds.join(' or ')}).`,
        ...at,
      })
    return out
  }
  const parent = byKey.get(element.parentKey)
  if (!parent)
    out.push({
      code: 'parent_missing',
      severity: 'error',
      message: `${what}: its parent ${element.parentKey} is not in the model.`,
      ...at,
    })
  else if (!rule.parentKinds.includes(parent.kind))
    out.push({
      code: 'parent_kind',
      severity: 'error',
      message: rule.parentKinds.length
        ? `${what}: the parent of a ${element.kind} must be a ${rule.parentKinds.join(' or ')}, not a ${parent.kind}.`
        : `${what}: a ${element.kind} has no parent.`,
      ...at,
    })
  if (isOwnAncestor(element, byKey))
    out.push({
      code: 'parent_cycle',
      severity: 'error',
      message: `${what}: it is its own ancestor.`,
      ...at,
    })
  return out
}

function relationProblems(model: ArchitectureModel, keys: ReadonlySet<string>): ModelProblem[] {
  const out: ModelProblem[] = []
  const seen = new Set<string>()
  for (const relation of model.relations) {
    const ref = relationRef(relation)
    const what = `Relation ${describeRelation(ref)}`
    const at = { relation: ref }
    const parsed = modelRelationSchema.safeParse(relation)
    if (!parsed.success) out.push(...schemaProblems(parsed.error.issues, at, what))
    for (const end of new Set([relation.fromKey, relation.toKey]))
      if (!keys.has(end))
        out.push({
          code: 'relation_end_missing',
          severity: 'error',
          message: `${what}: ${end} is not in the model.`,
          ...at,
        })
    const id = relationId(ref)
    if (seen.has(id))
      out.push({
        code: 'duplicate_relation',
        severity: 'error',
        message: `${what}: the model already holds a relation with these ends and label.`,
        ...at,
      })
    seen.add(id)
  }
  return out
}

function sizeProblems(model: ArchitectureModel): ModelProblem[] {
  const out: ModelProblem[] = []
  if (model.elements.length > MODEL_LIMITS.elements)
    out.push({
      code: 'invalid_value',
      severity: 'error',
      message: `The model holds more than ${MODEL_LIMITS.elements} elements.`,
    })
  if (model.relations.length > MODEL_LIMITS.relations)
    out.push({
      code: 'invalid_value',
      severity: 'error',
      message: `The model holds more than ${MODEL_LIMITS.relations} relations.`,
    })
  return out
}

/**
 * Every rule the model breaks, one problem each: the model's size first, then the elements' by key,
 * then the relations' by `(fromKey, toKey, label)`; the rules of one element or relation keep their
 * order. The order never depends on the order of `model.elements` or `model.relations`. `kinds` is
 * the registry to check parents against.
 */
function checkModel(
  model: ArchitectureModel,
  kinds: ModelKindRegistry = MODEL_ELEMENT_KINDS,
): ModelProblem[] {
  const byKey = new Map<string, ModelElement>()
  const elements: ModelProblem[] = []
  for (const element of model.elements) {
    // The first element of a duplicated key is the reference; each later one is the duplicate.
    if (byKey.has(element.key))
      elements.push({
        code: 'duplicate_key',
        severity: 'error',
        message: `Element ${element.key}: another element of the model has this key.`,
        key: element.key,
      })
    else byKey.set(element.key, element)
  }
  for (const element of model.elements) elements.push(...elementProblems(element, byKey, kinds))
  // Sorts are stable: the rules of one element or relation keep the order they were checked in.
  elements.sort((a, b) => compareText(a.key ?? '', b.key ?? ''))
  const relations = relationProblems(model, new Set(byKey.keys()))
  relations.sort((a, b) =>
    a.relation && b.relation ? compareRelations(a.relation, b.relation) : 0,
  )
  return [...sizeProblems(model), ...elements, ...relations]
}

export { checkModel }
