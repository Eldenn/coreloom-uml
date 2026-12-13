import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Architecture from '#app/architectures/models/architecture'
import DecisionPart from '#app/decisions/models/decision-part'
import { elementsNamedByParts, partIdentity } from '#app/decisions/services/decision-elements'
import { convertParts, type PartConversion } from '#app/decisions/services/decision-writes'
import Project from '#app/projects/models/project'

/*
 * The parts of views decisions named before their architecture was linked to the model: an
 * `element` part whose line names exactly one linked element of its view, as served, becomes a
 * `decision_elements` row and the part goes (`convertParts`, in `decision-writes.ts`). The
 * adoption calls `convertArchitectureParts` in the transaction that links an architecture; `node
 * ace model:convert-parts` runs it for the architectures already linked.
 */

/**
 * Converts the parts decisions of its project name on the views of a linked architecture, in the
 * caller's transaction, which holds the project row's lock (the adoption's link, or
 * `convertProjectParts`). A part of a decision of another project (the architecture moved since)
 * is left alone. Answers how many parts were converted; none while the views are not linked.
 */
export async function convertArchitectureParts(
  architecture: Architecture,
  trx: TransactionClientContract,
): Promise<number> {
  if (architecture.projectId === null || architecture.modelLinkedAt === null) return 0
  const parts = await DecisionPart.query({ client: trx })
    .where('type', 'element')
    .whereIn('diagramId', (diagrams) =>
      diagrams.from('diagrams').select('id').where('architecture_id', architecture.id),
    )
    .whereIn('decisionId', (decisions) =>
      decisions
        .from('decisions')
        .select('id')
        .where('project_id', architecture.projectId ?? 0),
    )
    .orderBy('id', 'asc')
  if (!parts.length) return 0
  const named = await elementsNamedByParts(parts, trx)
  const conversions: PartConversion[] = []
  for (const part of parts) {
    const elementId = named.get(partIdentity(part))
    if (elementId !== undefined)
      conversions.push({ partId: part.id, decisionId: part.decisionId, elementId })
  }
  return convertParts(conversions, trx)
}

/**
 * Converts the parts named on every linked architecture of a project, in one transaction under
 * the project row's lock (the order of every write under the model: the project first).
 */
export function convertProjectParts(
  projectId: number,
): Promise<{ architectures: number; parts: number }> {
  return db.transaction(async (trx) => {
    const project = await Project.query({ client: trx }).where('id', projectId).forUpdate().first()
    if (!project) return { architectures: 0, parts: 0 }
    const architectures = await Architecture.query({ client: trx })
      .where('projectId', projectId)
      .whereNotNull('modelLinkedAt')
      .orderBy('id', 'asc')
    let parts = 0
    for (const architecture of architectures)
      parts += await convertArchitectureParts(architecture, trx)
    return { architectures: architectures.length, parts }
  })
}
