import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import type { UmlSpec } from '@coreloom-uml/uml'
import type { TestContext } from '@japa/runner/core'
import type { CreatedApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'
import Diagram from '#app/diagrams/models/diagram'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import { McpTool } from '#app/mcp/constants/mcp'
import ModelElement from '#app/model/models/model-element'
import { updateElement } from '#app/model/services/model-writes'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * Shared steps of the linked views specs (`tests/functional/model/`): an owner, a project, views
 * saved through the routes, and every reader of a view's content.
 */

type Client = TestContext['client']

export const json = { accept: 'application/json' }
export const ON = { enabled: true, rollout: 100, rules: [] }

type Box = { id: string; kind?: string; label: string; [field: string]: unknown }

/** A C4 container view of these boxes (containers unless they say otherwise). */
export function c4(
  boxes: Box[],
  relations: { from: string; to: string; label?: string; technology?: string }[] = [],
  extra: Record<string, unknown> = {},
): UmlSpec {
  return {
    kind: 'c4',
    level: 'container',
    elements: boxes.map((box) => ({ kind: 'container', ...box })),
    relations,
    ...extra,
  } as UmlSpec
}

/** An owner (with the model's flag unless `model: false`), MCP on, and a project. */
export async function owner(client: Client, email: string, { model = true } = {}) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  if (model) await updateFlag(FeatureFlagKey.ArchitectureModel, ON, user)
  await updateFlag(FeatureFlagKey.McpServer, ON, user)
  await updateFlag(FeatureFlagKey.DiagramAssistant, ON, user)
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  const token = await client
    .post('/account/api-tokens')
    .headers(json)
    .loginAs(user)
    .json({ name: 'Agent', abilities: ['read'], expiresInDays: 30 })
  token.assertStatus(201)
  const secret = (token.body() as CreatedApiTokenOutput).secret
  return { user, project, secret }
}

/** An architecture created through the route, in `projectId` when given. */
export async function architecture(client: Client, user: User, projectId: number | null) {
  const created = await client
    .post('/architectures')
    .headers(json)
    .loginAs(user)
    .json({ title: 'Shop', ...(projectId ? { projectId } : {}) })
  created.assertStatus(201)
  return created.body().architecture as { id: number; modelLinked: boolean }
}

/** A view added from its JSON text, through the route. */
export async function addView(client: Client, user: User, architectureId: number, view: UmlSpec) {
  const created = await client
    .post(`/architectures/${architectureId}/diagrams`)
    .headers(json)
    .loginAs(user)
    .json({ title: 'View', source: JSON.stringify(view), format: 'json' })
  created.assertStatus(201)
  return created.body() as {
    diagram: { id: number; version: number; content: UmlSpec; modelRevision: number | null }
    modelProblems: { code: string }[]
  }
}

/** A content save, through the route. */
export function saveView(
  client: Client,
  user: User,
  architectureId: number,
  diagramId: number,
  body: { content: UmlSpec; version: number; modelRevision?: number | null; force?: boolean },
) {
  return client
    .patch(`/architectures/${architectureId}/diagrams/${diagramId}`)
    .headers(json)
    .loginAs(user)
    .json(body)
}

export const storedView = async (id: number) => {
  const diagram = await Diagram.findOrFail(id)
  return diagram
}

export const elementsOf = (projectId: number) =>
  ModelElement.query().where('projectId', projectId).orderBy('key', 'asc')

/** The element of that key in the project's model. */
export const elementOf = (projectId: number, key: string) =>
  ModelElement.query().where('projectId', projectId).where('key', key).firstOrFail()

/** Renames an element through the model's own write service, as the Model tab will. */
export async function renameInModel(project: Project, key: string, label: string) {
  const element = await elementOf(project.id, key)
  const written = await updateElement(project, element.id, { label })
  if (!written.ok) throw new Error(`Could not rename ${key}: ${written.reason}`)
}

/** The label of a C4 box (or a sequence participant) in a view. */
export function labelIn(view: UmlSpec | null, id: string): string | undefined {
  if (view?.kind === 'c4') return view.elements.find((e) => e.id === id)?.label
  if (view?.kind === 'sequence') return view.participants.find((p) => p.id === id)?.label
  return undefined
}

/** Every reader of a view's content: the editor, the share link, the text source and MCP. */
export async function readers(
  client: Client,
  user: User,
  secret: string,
  architectureId: number,
  diagramId: number,
) {
  const editor = await client.get(`/architectures/${architectureId}`).headers(json).loginAs(user)
  editor.assertStatus(200)
  const shared = await client
    .put(`/architectures/${architectureId}/sharing`)
    .headers(json)
    .loginAs(user)
    .json({ visibility: 'public' })
  shared.assertStatus(200)
  const token = (shared.body().sharing.link as string).split('/').pop()
  const visitor = await client.get(`/shared/${token}`).headers(json)
  visitor.assertStatus(200)
  const source = await client
    .get(`/architectures/${architectureId}/diagrams/${diagramId}/source`)
    .headers(json)
    .loginAs(user)
    .qs({ format: 'json' })
  source.assertStatus(200)
  const mcp = await client
    .post('/mcp')
    .header('accept', 'application/json, text/event-stream')
    .header('authorization', `Bearer ${secret}`)
    .json({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: McpTool.GetDiagram, arguments: { diagramId, format: 'json' } },
    })
  mcp.assertStatus(200)

  type Served = {
    id: number
    content: UmlSpec | null
    modelRevision: number | null
    version: number
  }
  const byId = (list: Served[]) => list.find((diagram) => diagram.id === diagramId) as Served
  const editorDiagram = byId(editor.body().architecture.diagrams)
  return {
    editor: editorDiagram,
    modelLinked: editor.body().architecture.modelLinked as boolean,
    shared: byId(visitor.body().architecture.diagrams).content,
    source: JSON.parse(source.body().source || 'null') as UmlSpec | null,
    sourceRevision: source.body().modelRevision as number | null,
    mcp: JSON.parse(mcp.body().result.content[0].text || 'null') as UmlSpec | null,
  }
}
