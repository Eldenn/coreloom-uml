import type { TextSubjects } from '@coreloom-uml/codemap'
import { CodeTextKind, CodeTextOrigin } from '#app/code-graphs/constants/code-graph-texts'
import CodeGraphText from '#app/code-graphs/models/code-graph-text'
import type {
  CodeGraphTextOutput,
  CodeGraphTextsOutput,
} from '#app/code-graphs/validators/code-graph-texts-output'
import { findOwnedProject } from '#app/projects/services/owned-project'
import type User from '#app/users/models/user'

/** The current fingerprint of each subject, by kind then key. */
export type Fingerprints = Record<CodeTextKind, ReadonlyMap<string, string>>

export function fingerprintsOf(subjects: TextSubjects): Fingerprints {
  return {
    [CodeTextKind.Module]: new Map(subjects.modules.map((s) => [s.key, s.fingerprint])),
    [CodeTextKind.Process]: new Map(subjects.processes.map((s) => [s.key, s.fingerprint])),
  }
}

/**
 * The one way a text leaves the API. `fingerprint` is the graph's current one for its key: a text
 * the model wrote is stale when it differs; one the owner wrote never is (no pass replaces it),
 * nor one whose key the graph does not hold. The model element linked to a node's code is not a
 * text's: it comes with the opened node (`GET /code-maps/:id/graph/nodes`, `graphNodeElement`).
 */
export function serializeCodeGraphText(
  text: CodeGraphText,
  fingerprint?: string,
): CodeGraphTextOutput {
  return {
    id: text.id,
    kind: text.kind,
    key: text.codeKey,
    name: text.name,
    sentence: text.sentence,
    origin: text.origin,
    stale:
      text.origin === CodeTextOrigin.Model &&
      fingerprint !== undefined &&
      fingerprint !== text.fingerprint,
    provider:
      text.providerKind && text.providerModel
        ? { kind: text.providerKind, model: text.providerModel }
        : null,
    updatedAt: text.updatedAt.toISO() ?? '',
  }
}

/** The project's texts of the graph's subjects, sorted by kind then key, and the keys without. */
export async function graphTexts(
  codeMapId: number,
  projectId: number,
  subjects: TextSubjects,
): Promise<CodeGraphTextsOutput> {
  const current = fingerprintsOf(subjects)
  const rows = await CodeGraphText.query()
    .where('projectId', projectId)
    .orderBy('kind', 'asc')
    .orderBy('codeKey', 'asc')
  const texts = rows.filter((row) => current[row.kind].has(row.codeKey))
  const has = new Set(texts.map((row) => `${row.kind}\u0000${row.codeKey}`))
  const without = (kind: CodeTextKind, keys: Iterable<string>) =>
    [...keys].filter((key) => !has.has(`${kind}\u0000${key}`))
  return {
    codeMapId,
    texts: texts.map((row) => serializeCodeGraphText(row, current[row.kind].get(row.codeKey))),
    missing: {
      modules: without(CodeTextKind.Module, current.module.keys()),
      processes: without(CodeTextKind.Process, current.process.keys()),
    },
  }
}

/**
 * The text with this id if `user` owns its project, else null: callers answer 404 either way.
 * Ownership is the project's (`findOwnedProject`), never `code_graph_texts.user_id`, which only
 * records who wrote the row first.
 */
export async function findOwnedCodeGraphText(
  id: number,
  user: User,
): Promise<CodeGraphText | null> {
  const text = await CodeGraphText.find(id)
  if (!text) return null
  return (await findOwnedProject(text.projectId, user)) ? text : null
}
