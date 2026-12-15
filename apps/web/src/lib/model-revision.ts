// Which revision of the architecture model a save of a linked view is based on. The API writes
// back to the model only what the save changed against what the editor was served
// (`extractFromView`, three-way): it needs the `modelRevision` the editor's text came from, not
// the one of the copy cached since (a write of the model elsewhere refetches the architecture,
// while the text being edited still shows the older names). Pure functions, used by the autosave.

/** Plain code-unit order, the same in every locale. */
function compareText(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** A JSON value written with its object keys in order, so two equal values give one text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => compareText(a, b))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** Whether two JSON values are equal, whatever the order of their objects' keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b)
}

/**
 * What the autosave does once a save of a view answered. `sent`: the content it sent; `answered`:
 * the content and revision the API answered (hydrated: an element changed in the model since the
 * editor's revision keeps the model's value); `newerPending`: whether the view changed again
 * while the save ran.
 * - `rebase`: the answer is what was sent, so the text being edited is the view at the answered
 *   revision: later saves are based on it.
 * - `reload`: the model kept newer values and nothing newer is waiting: the editor drops its text
 *   and shows the answer.
 * - `keep`: the model kept newer values but the view changed again meanwhile: that change was made
 *   on the older names, so it stays based on the older revision (the API keeps the model's values
 *   of the elements changed since, and the next answer brings them).
 */
export function afterLinkedSave({
  sent,
  answered,
  newerPending,
}: {
  sent: unknown
  answered: { content: unknown; modelRevision: number | null }
  newerPending: boolean
}): { action: 'rebase'; base: number | null } | { action: 'reload' } | { action: 'keep' } {
  if (sameJson(sent, answered.content)) return { action: 'rebase', base: answered.modelRevision }
  return newerPending ? { action: 'keep' } : { action: 'reload' }
}
