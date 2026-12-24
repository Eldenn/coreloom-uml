// What the Design tab's views share: their header, the states of a list being read, the message
// when the filters hide everything, and the control that opens a row.
import type * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useT } from '@/lib/locale'

/** A view's title, which takes the focus when the row that had it was the last one. */
export function ViewHeader({
  title,
  description,
  titleRef,
  children,
}: {
  title: string
  description: string
  titleRef?: React.Ref<HTMLHeadingElement>
  /** The view's actions. */
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
        <h2
          ref={titleRef}
          tabIndex={-1}
          className="m-0 w-fit scroll-mt-20 rounded-sm font-display text-lg font-semibold text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {title}
        </h2>
        <p className="m-0 max-w-prose text-[13px] text-muted-foreground">{description}</p>
      </div>
      {children !== undefined && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  )
}

/** A list being read, or that could not be; once read, `children`, kept through a failed refresh. */
export function ListState<T>({
  query,
  failed,
  children,
}: {
  query: { data: T | undefined; isError: boolean; refetch: () => unknown }
  /** What could not be loaded; the requirements and decisions unless said. */
  failed?: string
  children: (data: T) => React.ReactNode
}) {
  const t = useT().design
  if (query.data !== undefined) return children(query.data)
  if (query.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle className="line-clamp-none">{failed ?? t.loadFailed}</AlertTitle>
        <AlertDescription>
          {/* Inside a form too, where a button without a type would submit. */}
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  return (
    <div role="status" aria-label={t.loading} className="flex flex-col gap-2">
      {['first', 'second', 'third', 'fourth', 'fifth', 'sixth'].map((row) => (
        <Skeleton key={row} className="h-10 w-full" />
      ))}
    </div>
  )
}

/** A quiet sentence under a view's header. */
export function Note({ children }: { children: string }) {
  return <p className="m-0 text-[13px] text-muted-foreground">{children}</p>
}

/** Nothing recorded yet, or nothing the filters show (`onClear`). */
export function NoRow({ title, onClear }: { title: string; onClear?: () => void }) {
  const t = useT().design
  return (
    <Empty className="border py-10">
      <EmptyHeader>
        <EmptyTitle className="text-base">{title}</EmptyTitle>
      </EmptyHeader>
      {onClear && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onClear}>
            {t.clearFilters}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}

/**
 * A row's text, which opens its sheet: the whole row answers the pointer and shows the focus.
 * Another control of the row goes above it with `relative z-1`.
 */
export function RowButton({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      className="block w-full cursor-pointer text-left text-[14px] leading-5 text-foreground outline-none after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-inset focus-visible:after:ring-ring"
      onClick={onClick}
    >
      <span className="line-clamp-2 break-words">{children}</span>
    </button>
  )
}
