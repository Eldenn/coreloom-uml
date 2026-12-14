// The generated views of the Model tab and the editor's drill-down, worked out in the browser
// (plan D8): the project's model as `@coreloom-uml/uml` reads it, a system's context or containers
// generated from it (`generatedView`, never stored), which view a drill-down on a system or a
// container opens, and the breadcrumb trail that climbs back. Pure.
import {
  type ArchitectureModel,
  type C4Diagram,
  formatDiagramText,
  generatedView,
  lowerLevelOf,
  type ModelElementKind,
  type ModelElementShape,
  type ModelElementStatus,
  type ModelRelationInteraction,
} from '@coreloom-uml/uml'

/** What this reads of the model the API answers (`GET /projects/:id/model`). */
export interface ProjectModelRead {
  elements: readonly {
    id: number
    key: string
    kind: ModelElementKind
    parentId: number | null
    label: string
    description: string | null
    technology: string | null
    external: boolean
    shape: ModelElementShape | null
    status: ModelElementStatus
    owner: string | null
    tags: readonly string[]
    links: readonly { label?: string | null; url: string }[]
  }[]
  relations: readonly {
    fromId: number
    toId: number
    label: string
    technology: string | null
    interaction: ModelRelationInteraction | null
  }[]
}

/** The model by keys, as the pure functions of `@coreloom-uml/uml` take it. */
export function toArchitectureModel(model: ProjectModelRead): ArchitectureModel {
  const keyOf = new Map(model.elements.map((element) => [element.id, element.key]))
  return {
    elements: model.elements.map((element) => {
      const parentKey = element.parentId === null ? undefined : keyOf.get(element.parentId)
      return {
        key: element.key,
        kind: element.kind,
        label: element.label,
        status: element.status,
        tags: [...element.tags],
        links: element.links.map((link) => ({
          url: link.url,
          ...(link.label ? { label: link.label } : {}),
        })),
        ...(parentKey === undefined ? {} : { parentKey }),
        ...(element.description ? { description: element.description } : {}),
        ...(element.technology ? { technology: element.technology } : {}),
        ...(element.external ? { external: true } : {}),
        ...(element.shape ? { shape: element.shape } : {}),
        ...(element.owner ? { owner: element.owner } : {}),
      }
    }),
    relations: model.relations.flatMap((relation) => {
      const fromKey = keyOf.get(relation.fromId)
      const toKey = keyOf.get(relation.toId)
      if (fromKey === undefined || toKey === undefined) return []
      return [
        {
          fromKey,
          toKey,
          label: relation.label,
          ...(relation.technology ? { technology: relation.technology } : {}),
          ...(relation.interaction ? { interaction: relation.interaction } : {}),
        },
      ]
    }),
  }
}

export type GeneratedKind = 'context' | 'container'

/** A generated view of a system of the model: the C4 diagram, or null for a key not a system. */
export interface GeneratedView {
  kind: GeneratedKind
  system: { key: string; label: string }
  diagram: C4Diagram | null
}

export function generatedOf(
  model: ProjectModelRead,
  kind: GeneratedKind,
  systemKey: string,
): GeneratedView {
  const system = model.elements.find((element) => element.key === systemKey)
  return {
    kind,
    system: { key: systemKey, label: system?.label ?? systemKey },
    diagram: generatedView(toArchitectureModel(model), { kind, system: systemKey }),
  }
}

/**
 * What "Save as a view" sends: the generated view as Mermaid text, like the project's other C4
 * views, so the editor opens it on its Mermaid tab. The content's own title is the generator's
 * English one: the title typed wins.
 */
export function savedViewSource(
  diagram: C4Diagram,
  title: string,
): { source: string; format: 'mermaid' } {
  return { source: formatDiagramText({ ...diagram, title }, 'mermaid'), format: 'mermaid' }
}

/** A view an element's sheet lists, with its C4 level (`appearances`). */
export interface AppearanceRead {
  architectureId: number
  architectureTitle: string
  diagramId: number
  title: string
  kind: string
  level: 'context' | 'container' | 'component' | null
  /** Whether the view draws the element as one of its boundaries: its inside. */
  asBoundary: boolean
}

export type DrillDown =
  | { to: 'view'; view: AppearanceRead }
  | { to: 'generated'; kind: GeneratedKind; systemKey: string }
  | { to: 'nothing' }

/**
 * What a drill-down on an element opens: the project's C4 view of the level below that draws its
 * inside (the element as a boundary, never a box seen from outside, never the view open), one of
 * the architecture open first, else the first listed; else, for a system, its generated
 * containers; else nothing (a container with no component view, a person, a component).
 */
export function drillDown(
  element: { key: string; kind: ModelElementKind },
  appearances: readonly AppearanceRead[],
  open: { architectureId: number; diagramId: number },
): DrillDown {
  const level = lowerLevelOf(element)
  if (level === null) return { to: 'nothing' }
  const below = appearances.filter(
    (view) =>
      view.kind === 'c4' &&
      view.level === level &&
      view.asBoundary &&
      view.diagramId !== open.diagramId,
  )
  const view =
    below.find((candidate) => candidate.architectureId === open.architectureId) ?? below.at(0)
  if (view) return { to: 'view', view }
  return element.kind === 'system'
    ? { to: 'generated', kind: 'container', systemKey: element.key }
    : { to: 'nothing' }
}

/** One step of the way down: the view a drill-down left, to climb back to. */
export interface Crumb {
  architectureId: number
  diagramId: number
  title: string
}

/** How many steps the trail keeps: the oldest go first. */
export const TRAIL_LIMIT = 8

/** The trail once a drill-down left `here`; going down into a view already on it cuts it there. */
export function trailAfter(
  trail: readonly Crumb[],
  here: Crumb,
  next: Pick<Crumb, 'diagramId'>,
): Crumb[] {
  const back = trail.findIndex((crumb) => crumb.diagramId === next.diagramId)
  if (back !== -1) return trail.slice(0, back)
  return [...trail, here].slice(-TRAIL_LIMIT)
}

/** Each step of the trail with the trail to carry when climbing back to it. */
export function crumbsOf(trail: readonly Crumb[]): { crumb: Crumb; trail: Crumb[] }[] {
  return trail.map((crumb, index) => ({ crumb, trail: trail.slice(0, index) }))
}

/** A generated view's title: "Context of Shop", "Containers of Shop" (the app's words). */
export function generatedTitle(
  view: Pick<GeneratedView, 'kind' | 'system'>,
  t: { context: (system: string) => string; containers: (system: string) => string },
): string {
  return view.kind === 'context' ? t.context(view.system.label) : t.containers(view.system.label)
}
