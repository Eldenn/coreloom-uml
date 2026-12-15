'use client'

// Coreloom UI — FieldDiff. The fields a change touches, each with its value before and after, as
// plain text: a record renamed, a setting switched, an element a reviewer is asked to accept. An
// empty value is shown as such (a creation has nothing before, a removal nothing after). Use it
// alone or in ChangeProposalCard's `diff` slot; `diffFields` builds the list from two records.
import { ArrowRightIcon } from 'lucide-react'

import { balanceBidi } from '@/lib/bidi'
import { useCoreloomI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** A value as the app shows it, already turned into text. Null and undefined read as empty. */
type FieldValue = string | null | undefined

/** One field that changes. */
interface FieldChange {
  /** The field's name, as people read it ("Name", "Visibility"). */
  name: string
  /** The value before the change: empty when the field is new. */
  before?: FieldValue
  /** The value after the change: empty when the field is removed. */
  after?: FieldValue
}

interface FieldDiffProps {
  fields: readonly FieldChange[]
  className?: string
}

/** Tinted like DiffViewer's lines; the side is also said in words and shown by the arrow. */
const TONE = {
  before: 'bg-destructive-subtle text-fg-secondary',
  after: 'bg-success-subtle text-foreground',
} as const

const isEmpty = (value: FieldValue): value is '' | null | undefined =>
  value === undefined || value === null || value === ''

/**
 * The fields whose value differs between two records, in the order of `before` then the keys only
 * `after` has. Null, undefined and '' are the same empty value, so they never count as a change.
 * `labels` names the fields for people (`{ visibility: 'Visibility' }`); the key is used otherwise.
 */
function diffFields(
  before: Readonly<Record<string, FieldValue>>,
  after: Readonly<Record<string, FieldValue>>,
  options: { labels?: Readonly<Record<string, string>> } = {},
): FieldChange[] {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  // Own keys only: a record without `constructor` must not read Object's.
  const read = <T,>(record: Readonly<Record<string, T>>, key: string) =>
    Object.hasOwn(record, key) ? record[key] : undefined
  return keys
    .map((key) => ({
      name: read(options.labels ?? {}, key) ?? key,
      before: read(before, key),
      after: read(after, key),
    }))
    .filter((field) => (field.before ?? '') !== (field.after ?? ''))
}

function Value({ value, side }: { value: FieldValue; side: 'before' | 'after' }) {
  const t = useCoreloomI18n().messages.fieldDiff
  const empty = isEmpty(value)
  return (
    <span
      data-side={side}
      data-empty={empty || undefined}
      className={cn(
        'min-w-0 rounded-sm px-1.5 py-0.5 text-[13px] leading-5 break-words whitespace-pre-wrap',
        empty ? 'border border-dashed border-border text-muted-foreground italic' : TONE[side],
      )}
    >
      {/* Screen readers hear which side it is; sighted people read it from the order and arrow. */}
      <span className="sr-only">{side === 'before' ? t.beforeValue : t.afterValue} </span>
      {empty ? t.empty : <bdi>{balanceBidi(value)}</bdi>}
    </span>
  )
}

function FieldDiff({ fields, className }: FieldDiffProps) {
  const t = useCoreloomI18n().messages.fieldDiff
  if (fields.length === 0) {
    return (
      <p data-slot="field-diff" className={cn('text-[13px] text-muted-foreground', className)}>
        {t.none}
      </p>
    )
  }
  return (
    <div data-slot="field-diff" className={cn('@container min-w-0', className)}>
      {/* Column names for wide layouts; each value also carries its side for screen readers. */}
      <div
        aria-hidden
        className="mb-1 hidden grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)_1rem_minmax(0,1fr)] gap-x-3 font-mono text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase @md:grid"
      >
        <span>{t.field}</span>
        <span>{t.before}</span>
        <span />
        <span>{t.after}</span>
      </div>
      <dl className="m-0 flex flex-col divide-y divide-border-subtle">
        {fields.map((field, i) => (
          <div
            // eslint-disable-next-line @eslint-react/no-array-index-key -- two fields may share a name
            key={i}
            data-slot="field-diff-row"
            className="grid gap-1 py-1.5 first:pt-0 last:pb-0 @md:grid-cols-[minmax(6rem,11rem)_minmax(0,1fr)] @md:gap-x-3"
          >
            <dt className="min-w-0 text-[12.5px] font-medium break-words text-fg-secondary @md:pt-0.5">
              <bdi>{balanceBidi(field.name)}</bdi>
            </dt>
            <dd className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-1 @md:grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] @md:gap-x-3">
              <Value value={field.before} side="before" />
              <ArrowRightIcon
                aria-hidden
                className="size-3.5 rotate-90 self-center justify-self-start text-muted-foreground @md:mt-1 @md:rotate-0 @md:self-start"
              />
              <Value value={field.after} side="after" />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export { diffFields, type FieldChange, FieldDiff, type FieldDiffProps, type FieldValue }
