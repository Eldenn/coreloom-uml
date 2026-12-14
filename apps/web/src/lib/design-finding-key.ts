// The React key of a row of the design review. A finding of the records is about a requirement or
// a decision; one of the architecture model names the keys of the model it is about (an element,
// or a relation's source then target), and its subject is made of labels, which two elements may
// share: only those keys tell such rows apart.
import type { DesignFinding } from '@/lib/design-records'

type KeyedFinding = Pick<DesignFinding, 'kind' | 'subject' | 'requirementId' | 'decisionId'> & {
  keys?: readonly string[]
}

export function designFindingKey(finding: KeyedFinding): string {
  const about =
    finding.keys !== undefined
      ? `element:${finding.keys.join(',')}`
      : `record:${String(finding.requirementId ?? finding.decisionId)}`
  return `${finding.kind}-${about}-${finding.subject}`
}
