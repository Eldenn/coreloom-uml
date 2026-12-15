// The owner's own rules: lines written by hand or accepted from a model's proposals, ordered, edited
// and deleted one by one.
import { PencilIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Highlight } from '@/components/ui/highlight'
import { toast } from '@/components/ui/sonner'
import { SortableList } from '@/components/ui/sortable-list'
import {
  type AgentConfig,
  type AgentRule,
  RULES_MAX,
  useDeleteRule,
  useUpdateRule,
} from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'

/** The rule that moved between two orders of the same ids, and where it went. */
function movedRule(before: string[], after: string[]): { id: string; position: number } | null {
  const first = before.findIndex((id, index) => after[index] !== id)
  if (first < 0) return null
  const last = before.findLastIndex((id, index) => after[index] !== id)
  const forward = before.at(first) === after.at(last)
  const id = forward ? before.at(first) : before.at(last)
  return id === undefined ? null : { id, position: forward ? last : first }
}

/** The owner's own rules, in the order they are written; a search lists the ones it finds. */
export function OwnRules({
  configId,
  config,
  found,
  terms,
  onEdit,
  onDeleted,
}: {
  configId: number
  config: AgentConfig
  /** The rules the search finds, all of them without one. */
  found: AgentRule[]
  terms: readonly string[]
  onEdit: (rule: AgentRule) => void
  onDeleted: () => void
}) {
  const t = useT()
  const update = useUpdateRule(configId)
  const remove = useDeleteRule(configId)
  // Shown while a move is saved, so the list does not jump back first.
  const [moving, setMoving] = React.useState<string[] | null>(null)
  const ids = config.rules.map((rule) => String(rule.id))
  const full = config.rules.length >= RULES_MAX

  const origin = (rule: AgentRule) =>
    `${rule.section} · ${rule.source === 'llm' ? t.agents.ruleSourceLlm : t.agents.ruleSourceManual}`

  const actions = (rule: AgentRule) => (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={`${t.agents.editRule}: ${rule.text}`}
        onClick={() => {
          onEdit(rule)
        }}
      >
        <PencilIcon />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7"
        aria-label={`${t.agents.remove}: ${rule.text}`}
        disabled={remove.isPending}
        onClick={() => {
          remove.mutate(rule.id, {
            onSuccess: () => {
              toast.success(t.agents.ruleDeleted)
              onDeleted()
            },
            onError: (error) => toast.error(getErrorMessage(error, t.agents.failed)),
          })
        }}
      >
        <Trash2Icon />
      </Button>
    </>
  )

  // A filtered list has no order to change: plain rows, with the words found marked.
  if (terms.length > 0)
    return (
      <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
        {found.map((rule) => (
          <li key={rule.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="m-0 text-[14px] leading-[1.45] break-words text-foreground">
                <Highlight text={rule.text} query={terms} />
              </p>
              <p className="m-0 text-[12.5px] text-muted-foreground">{origin(rule)}</p>
            </div>
            <div className="flex shrink-0">{actions(rule)}</div>
          </li>
        ))}
      </ul>
    )

  if (config.rules.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.agents.ownEmpty}</p>

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[13px] text-muted-foreground">
        {full ? t.agents.rulesFull(RULES_MAX) : t.agents.ownHint(RULES_MAX)}
      </p>
      <SortableList
        aria-label={t.agents.ownTitle}
        numbered={false}
        wrap
        disabled={update.isPending}
        options={config.rules.map((rule) => ({
          value: String(rule.id),
          label: rule.text,
          description: origin(rule),
          actions: actions(rule),
        }))}
        value={moving ?? ids}
        onValueChange={(order) => {
          const moved = movedRule(ids, order)
          if (!moved) return
          setMoving(order)
          update.mutate(
            { ruleId: Number(moved.id), position: moved.position },
            {
              onError: (error) => toast.error(getErrorMessage(error, t.agents.failed)),
              onSettled: () => {
                setMoving(null)
              },
            },
          )
        }}
      />
    </div>
  )
}
