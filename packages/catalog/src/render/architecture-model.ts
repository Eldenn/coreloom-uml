import { inlineMarkdown } from './markdown.ts'

/**
 * A project's architecture model as the generated AGENTS.md shows it: its systems, its containers
 * with their technology, the relations between them and the elements no new code should call.
 * The API fills it (sorted, deprecated elements only under `deprecated`), the renderer only
 * writes what it is given.
 */
export type AgentContextModel = {
  systems: { key: string; label: string; external: boolean }[]
  /** `system`: the key of the system it is in, when it has one. */
  containers: { key: string; label: string; technology: string | null; system: string | null }[]
  /** Between systems and containers, by key, stored or implied by inner ones; `label` is `''` when it has none. */
  relations: { from: string; to: string; label: string }[]
  /** Every element whose status is `deprecated`, of any kind. */
  deprecated: { key: string; label: string; kind: string }[]
}

/**
 * When a coding agent sends the owner a proposal instead of letting the model fall behind the
 * code. Rendered only with the built-in Coreloom UML tool attached and `architectureAgents` set
 * (`proposalLines`): the agent has no other way to call these tools.
 */
export const PROPOSE_ARCHITECTURE_RULE =
  'If your Coreloom UML server lists `propose_architecture_change` (its key has the `write` ability): when you add, remove or rewire a service, a module, a data store or an external system, call it with the elements and relations concerned before opening the pull request, after reading the model with `get_model`. Never repeat what `list_architecture_proposals` shows as waiting or refused.'

/** Systems, containers, relations and deprecated elements listed: past it, a count. */
export const MODEL_ITEMS_MAX = 40

/** Longest label, technology or kind written for one element or relation. */
const MODEL_TEXT_MAX_LENGTH = 200

/** A model key (a Mermaid identifier) as code; anything else as escaped text. */
const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

function key(value: string): string {
  return KEY.test(value) ? `\`${value}\`` : inlineMarkdown(value, MODEL_TEXT_MAX_LENGTH)
}

const text = (value: string) => inlineMarkdown(value, MODEL_TEXT_MAX_LENGTH)

/** One line: the first `MODEL_ITEMS_MAX` items, then how many more Coreloom UML holds. */
function line(intro: string, items: string[]): string[] {
  if (items.length === 0) return []
  const more = items.length - MODEL_ITEMS_MAX
  const tail = more > 0 ? `, and ${String(more)} more in Coreloom UML` : ''
  return [`${intro} ${items.slice(0, MODEL_ITEMS_MAX).join(', ')}${tail}.`]
}

/**
 * The lines the `Architecture` section starts with, as inline Markdown (every label escaped,
 * markers removed); none for an absent or empty model, so the section reads as it did.
 */
export function modelLines(model: AgentContextModel | undefined): string[] {
  if (!model) return []
  const element = (label: string, details: string[]) =>
    `**${text(label) || 'Untitled'}** (${details.join(', ')})`
  return [
    ...line(
      'Systems of the architecture model, by the key its views use:',
      model.systems.map((system) =>
        element(system.label, [key(system.key), ...(system.external ? ['external'] : [])]),
      ),
    ),
    ...line(
      'Containers:',
      model.containers.map((container) =>
        element(container.label, [
          key(container.key),
          ...(container.technology ? [text(container.technology)] : []),
          ...(container.system === null ? [] : [`in ${key(container.system)}`]),
        ]),
      ),
    ),
    ...line(
      'Relations:',
      model.relations.map(
        (relation) =>
          `${key(relation.from)} → ${key(relation.to)}${relation.label ? ` (${text(relation.label)})` : ''}`,
      ),
    ),
    ...line(
      'Do not add new calls to:',
      model.deprecated.map((item) => element(item.label, [key(item.key), text(item.kind)])),
    ),
  ]
}

/**
 * The rule that tells the agent when to propose a change to the model: only when the input says
 * proposals are on (`architectureAgents`, set by the API from its flags: the catalog reads none)
 * and the agent reaches the tools through the built-in server.
 */
export function proposalLines(architectureAgents: boolean | undefined, builtin: boolean): string[] {
  return architectureAgents === true && builtin ? [PROPOSE_ARCHITECTURE_RULE] : []
}
