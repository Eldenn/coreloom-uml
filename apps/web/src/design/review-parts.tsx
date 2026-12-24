// What the Review view's groups share: their heading, the buttons that mark a finding handled, and
// a line that unfolds the items it counts.
import { CheckIcon, ChevronRightIcon, EyeOffIcon, RotateCcwIcon } from 'lucide-react'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { DesignModelFinding } from '@/lib/design-records'
import { useCoreloomI18n } from '@/lib/i18n'
import { useLocale, useT } from '@/lib/locale'

export type Resolution = DesignModelFinding['resolution']

export function ReviewGroup({
  title,
  text,
  titleRef,
  action,
  children,
}: {
  title: string
  text: string
  titleRef?: React.Ref<HTMLHeadingElement>
  action?: React.ReactNode
  children: React.ReactNode
}) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
          <h3
            ref={titleRef}
            id={id}
            tabIndex={-1}
            className="m-0 w-fit scroll-mt-20 rounded-sm text-[15px] font-semibold text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            {title}
          </h3>
          <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{text}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** An action of a row: its icon, with its word on a phone, where nothing hovers. */
export function RowAction({
  icon,
  word,
  name,
  disabled,
  describedBy,
  onClick,
}: {
  icon: React.ReactNode
  word: string
  /** What it does and to which finding. */
  name: string
  disabled: boolean
  /** The id of what says why it is held. */
  describedBy?: string
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={name}
          aria-describedby={describedBy}
          onClick={onClick}
        >
          {icon}
          <span className="md:sr-only">{word}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{word}</TooltipContent>
    </Tooltip>
  )
}

/** Done and Ignore, or Reopen once it is handled. */
export function ResolveActions({
  name,
  resolution,
  disabled,
  onResolve,
}: {
  name: string
  resolution: Resolution
  disabled: boolean
  onResolve: (resolution: Resolution) => void
}) {
  const t = useT().design
  const words = useCoreloomI18n().messages.findingCard
  if (resolution !== 'open')
    return (
      <>
        <span className="mr-1 text-[13px] text-muted-foreground">{words.resolved[resolution]}</span>
        <RowAction
          icon={<RotateCcwIcon aria-hidden />}
          word={words.reopen}
          name={t.reopenItem(name)}
          disabled={disabled}
          onClick={() => {
            onResolve('open')
          }}
        />
      </>
    )
  return (
    <>
      <RowAction
        icon={<CheckIcon aria-hidden />}
        word={t.done}
        name={t.markDone(name)}
        disabled={disabled}
        onClick={() => {
          onResolve('done')
        }}
      />
      <RowAction
        icon={<EyeOffIcon aria-hidden />}
        word={words.dismiss}
        name={t.ignoreItem(name)}
        disabled={disabled}
        onClick={() => {
          onResolve('dismissed')
        }}
      />
    </>
  )
}

/** One line with how many it holds, which unfolds them. */
export function Fold({
  title,
  count,
  children,
}: {
  title: string
  count: number
  children: React.ReactNode
}) {
  const { locale } = useLocale()
  return (
    <Collapsible className="border-b border-border-subtle">
      <CollapsibleTrigger className="group flex w-full cursor-pointer items-start gap-2 rounded-sm px-2 py-2.5 text-left text-[14px] leading-5 text-foreground outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring">
        <ChevronRightIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-fast group-data-[state=open]:rotate-90"
        />
        <span className="min-w-0 flex-1">{title}</span>
        <span className="text-[13px] text-muted-foreground tabular-nums">
          {new Intl.NumberFormat(locale).format(count)}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pr-2 pb-3 pl-8 text-[13px]">{children}</CollapsibleContent>
    </Collapsible>
  )
}
