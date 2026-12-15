import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MCP_MODEL_MAX, McpTool } from '#app/mcp/constants/mcp'
import { getElementInput, getModelInput } from '#app/mcp/validators/mcp-model-input'
import ModelElement from '#app/model/models/model-element'
import { compactModel, elementByKey } from '#app/model/services/model-reads'
import type Project from '#app/projects/models/project'
import { findOwnedProject } from '#app/projects/services/owned-project'
import type User from '#app/users/models/user'

/*
 * The architecture model's tools (`MODEL_TOOLS`), listed only while `architecture-model` is on
 * for the account too. They read the project's model from what is stored and write nothing.
 */

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const
const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
})
/** A tool error the agent reads. Something that isn't the caller's reads as not found. */
const failure = (message: string) => ({
  content: [{ type: 'text' as const, text: message }],
  isError: true,
})

/**
 * The ids of the project's model elements these keys name (case-sensitive, like the views' ids),
 * or the positions of the keys that name none: a message names a key by its position only (it is
 * a stranger's text). For `propose_decision`'s `elementKeys`.
 */
export async function elementIdsByKey(
  project: Project,
  keys: readonly string[],
): Promise<{ ids: number[] } | { unknown: string[] }> {
  if (!keys.length) return { ids: [] }
  const rows = await ModelElement.query()
    .where('projectId', project.id)
    .whereIn('key', [...new Set(keys)])
    .select('id', 'key')
  const idOf = new Map(rows.map((row) => [row.key, row.id]))
  const unknown = keys.flatMap((key, index) => (idOf.has(key) ? [] : [`elementKeys[${index}]`]))
  if (unknown.length) return { unknown }
  return { ids: [...new Set(keys.map((key) => idOf.get(key) as number))] }
}

export function registerModelTools(server: McpServer, user: User) {
  server.registerTool(
    McpTool.GetModel,
    {
      description:
        "Returns a project's architecture model: the people, systems, containers and components " +
        'its C4 views and sequence diagrams show, each once, as a tree (key, kind, label, ' +
        'technology, status: current, planned or deprecated; what each one holds under ' +
        'children), then the relations between them, those the model implies from inner ones ' +
        `marked implied. At most ${String(MCP_MODEL_MAX)} elements and relations: leftOut counts ` +
        'the rest, read them with under or get_element. A key is the id the views use for that ' +
        'element. Read before changing code a diagram describes, and do not add calls to a ' +
        'deprecated element.',
      inputSchema: getModelInput,
      annotations: READ_ONLY,
    },
    async ({ projectId, under }) => {
      const project = await findOwnedProject(projectId, user)
      if (!project) return failure('Project not found')
      const model = await compactModel(project.id, {
        ...(under === undefined ? {} : { under }),
        max: MCP_MODEL_MAX,
      })
      if (!model) return failure('Element not found')
      return json({ projectId: project.id, ...model })
    },
  )

  server.registerTool(
    McpTool.GetElement,
    {
      description:
        "Returns one element of a project's architecture model by its key: its attributes " +
        '(label, description, technology, status, owner, tags, links), its parent and children, ' +
        'its relations both ways (those the model implies marked implied), the views of the ' +
        'project that draw it (list_diagrams, get_diagram) and, with requirements and decisions ' +
        'turned on, the decisions that name it, with the requirements they serve (list_decisions).',
      inputSchema: getElementInput,
      annotations: READ_ONLY,
    },
    async ({ projectId, key }) => {
      const project = await findOwnedProject(projectId, user)
      if (!project) return failure('Project not found')
      const element = await elementByKey(project, key, user)
      if (!element) return failure('Element not found')
      return json(element)
    },
  )
}
