import db from '@adonisjs/lucid/services/db'
import type { ModuleTextSubject, ProcessTextSubject, TextSubjects } from '@coreloom-uml/codemap'
import type { CodeText } from '@coreloom-uml/llm'
import { CodeTextKind, CodeTextOrigin } from '#app/code-graphs/constants/code-graph-texts'
import CodeGraphText from '#app/code-graphs/models/code-graph-text'
import type { Fingerprints } from '#app/code-graphs/services/code-graph-texts'

/** What one pass may write: the subjects asked that need a text, and how many it leaves aside. */
export type TextBatch = {
  modules: ModuleTextSubject[]
  processes: ProcessTextSubject[]
  /** Keys asked and left aside: unknown to the graph, written by the owner, or up to date. */
  skipped: number
}

/**
 * The subjects of the keys asked that a pass writes: keys of the graph whose text is missing, or
 * written by the model from a structure that changed since. A text the owner wrote is never
 * written again, stale or not.
 */
export async function textsToWrite(
  projectId: number,
  subjects: TextSubjects,
  asked: { modules: readonly string[]; processes: readonly string[] },
): Promise<TextBatch> {
  const keys = [...asked.modules, ...asked.processes]
  const rows = keys.length
    ? await CodeGraphText.query().where('projectId', projectId).whereIn('codeKey', keys)
    : []
  const stored = new Map(rows.map((row) => [`${row.kind}\u0000${row.codeKey}`, row]))
  const needs = (kind: CodeTextKind, subject: { key: string; fingerprint: string }) => {
    const row = stored.get(`${kind}\u0000${subject.key}`)
    return !row || (row.origin === CodeTextOrigin.Model && row.fingerprint !== subject.fingerprint)
  }
  const pick = <T extends { key: string; fingerprint: string }>(
    kind: CodeTextKind,
    all: readonly T[],
    wanted: readonly string[],
  ) => {
    const byKey = new Map(all.map((subject) => [subject.key, subject]))
    return wanted.flatMap((key) => {
      const subject = byKey.get(key)
      return subject && needs(kind, subject) ? [subject] : []
    })
  }
  const modules = pick(CodeTextKind.Module, subjects.modules, asked.modules)
  const processes = pick(CodeTextKind.Process, subjects.processes, asked.processes)
  return { modules, processes, skipped: keys.length - modules.length - processes.length }
}

/**
 * Stores what the model wrote, in one transaction: one row per text, created or replaced, never
 * over a text the owner wrote meanwhile (the upsert's condition, checked by the database). Each
 * keeps the fingerprint of the structure it was written from and the provider kind and model,
 * never a credential. Answers the rows written.
 */
export async function storeModelTexts(
  owner: { projectId: number; userId: number },
  written: Record<CodeTextKind, readonly CodeText[]>,
  fingerprints: Fingerprints,
  provider: { kind: string; model: string },
): Promise<CodeGraphText[]> {
  const ids: number[] = []
  await db.transaction(async (trx) => {
    for (const kind of [CodeTextKind.Module, CodeTextKind.Process]) {
      for (const text of written[kind]) {
        const fingerprint = fingerprints[kind].get(text.key)
        if (fingerprint === undefined) continue
        const result = await trx.rawQuery(
          `INSERT INTO code_graph_texts
             (project_id, user_id, code_key, kind, name, sentence, origin, fingerprint,
              provider_kind, provider_model, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, now(), now())
           ON CONFLICT (project_id, kind, md5(code_key)) DO UPDATE SET
             name = excluded.name,
             sentence = excluded.sentence,
             fingerprint = excluded.fingerprint,
             provider_kind = excluded.provider_kind,
             provider_model = excluded.provider_model,
             updated_at = excluded.updated_at
           WHERE code_graph_texts.origin = ? AND code_graph_texts.code_key = excluded.code_key
           RETURNING id`,
          [
            owner.projectId,
            owner.userId,
            text.key,
            kind,
            text.name,
            text.sentence,
            CodeTextOrigin.Model,
            fingerprint,
            provider.kind,
            provider.model,
            CodeTextOrigin.Model,
          ],
        )
        for (const row of result.rows as { id: number }[]) ids.push(row.id)
      }
    }
  })
  if (ids.length === 0) return []
  return CodeGraphText.query().whereIn('id', ids).orderBy('kind', 'asc').orderBy('codeKey', 'asc')
}
