// The React key of a row of the design review. A finding of the records is about a requirement or
// a decision; one of the architecture model is about an element, and its subject is the element's
// label, which two elements may share: only the element's key tells such rows apart.
import type { DesignFinding } from '@/lib/design-records'

type KeyedFinding = Pick<DesignFinding, 'kind' | 'subject' | 'requirementId' | 'decisionId'> & {
  elementKey?: string
}

export function designFindingKey(finding: KeyedFinding): string {
  const about =
    finding.elementKey !== undefined
      ? `element:${finding.elementKey}`
      : `record:${String(finding.requirementId ?? finding.decisionId)}`
  return `${finding.kind}-${about}-${finding.subject}`
}
