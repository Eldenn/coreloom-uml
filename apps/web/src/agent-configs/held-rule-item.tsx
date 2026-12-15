// A ready-made rule held, as one row of the rules.
import { ChevronRightIcon, PencilIcon, XIcon } from 'lucide-react'
import * as React from 'react'

import { AppliedBadge, RuleText } from '@/agent-configs/rule-text'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { EditableText } from '@/components/ui/editable-text'
import { toast } from '@/components/ui/sonner'
import { useSaveReadyRules } from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useLocale, useT } from '@/lib/locale'
import {
  fillValue,
  groupLines,
  type HeldRuleRow,
  plainText,
  RULE_VALUE_MAX_LENGTH,
} from '@/lib/ready-rules'
import { cn } from '@/lib/utils'

/**
 * A ready-made rule held, as a row: its name over its section and its group's label (many names, such as "Something
 * else", say nothing alone), its text when it takes one, and what it writes once opened.
 */
export function HeldRuleItem({
  configId,
  row: { group, rule, value, choices },
  terms,
  inLines,
  onBrowse,
  onLastRemoved,
}: {
  configId: number
  row: HeldRuleRow
  terms: readonly string[]
  /** The search found it by its lines only: they are shown. */
  inLines: boolean
  onBrowse: (slot?: string) => void
  onLastRemoved: () => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const save = useSaveReadyRules(configId)
  const itemRef = React.useRef<HTMLLIElement>(null)
  const [opened, setOpened] = React.useState<boolean | null>(null)
  const open = opened ?? inLines
  const title = fillValue(rule.title[locale], rule, value)
  const label = group.label[locale].replace(/\s*:$/, '')
  const name = `${plainText(label)} · ${plainText(title)}`
  const lines = [
    ...rule.lines.map((line) => fillValue(line, rule, value)),
    ...groupLines(group, choices),
  ]

  const put = (rules: typeof choices, done?: () => void) => {
    save.mutate(
      { slot: group.slot, rules },
      {
        onSuccess: done,
        onError: (error) => toast.error(getErrorMessage(error, t.agents.failed)),
      },
    )
  }

  return (
    <li ref={itemRef}>
      <Collapsible open={open} onOpenChange={setOpened}>
        <div className="flex flex-wrap items-center gap-x-2 py-1">
          <CollapsibleTrigger className="group flex min-w-0 flex-1 basis-40 cursor-pointer items-start gap-2 rounded-sm py-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
            <ChevronRightIcon
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-fast group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                className={cn('text-[14px] leading-[1.45] text-foreground', !open && 'truncate')}
              >
                <RuleText text={title} terms={terms} />
              </span>
              <span
                className={cn(
                  'text-[12.5px] leading-[1.45] text-muted-foreground',
                  !open && 'truncate',
                )}
              >
                <RuleText text={`${group.section} · ${label}`} terms={terms} />
              </span>
            </span>
          </CollapsibleTrigger>
          {rule.input && (
            <div className="w-52 min-w-0 px-1.5 max-sm:order-last max-sm:w-full max-sm:pb-1 max-sm:pl-7.5">
              <EditableText
                className="font-mono text-[13px] [font-variant-ligatures:none]"
                inputClassName="font-mono text-[13px] [font-variant-ligatures:none]"
                value={value ?? ''}
                label={t.agents.ready.valueOf(name)}
                required
                maxLength={RULE_VALUE_MAX_LENGTH}
                onValueChange={(text) => {
                  put(
                    choices.map((item) =>
                      item.rule === rule.id ? { ...item, value: text } : item,
                    ),
                  )
                }}
              />
            </div>
          )}
          {rule.applied && <AppliedBadge explained />}
          <div className="flex shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t.agents.ready.changeGroup(plainText(label))}
              onClick={() => {
                onBrowse(group.slot)
              }}
            >
              <PencilIcon />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t.agents.ready.removeRule(name)}
              onClick={() => {
                // Its row goes at once: the focus moves to a neighbour's name before it is lost.
                const item = itemRef.current
                const neighbour = item?.nextElementSibling ?? item?.previousElementSibling
                const next = neighbour?.querySelector('button')
                if (next) next.focus()
                else onLastRemoved()
                put(
                  choices.filter((choice) => choice.rule !== rule.id),
                  () => {
                    toast.success(t.agents.ready.removed)
                  },
                )
              }}
            >
              <XIcon />
            </Button>
          </div>
        </div>
        <CollapsibleContent>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 pb-3 pl-6 text-[13px] leading-normal text-fg-secondary">
            {lines.map((line) => (
              <li key={line}>
                <RuleText text={line} terms={terms} />
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
