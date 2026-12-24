// The side sheet a row opens: everything its record holds, on the right of the list it came from.
import * as React from 'react'

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

export function ItemSheet<T extends { id: number }>({
  item,
  title,
  description,
  footer,
  onClose,
  onClosed,
  children,
}: {
  /** The record open; closed when undefined. */
  item: T | undefined
  title: (item: T) => string
  /** A few quiet words above the title: a priority, a status. */
  description: (item: T) => React.ReactNode
  footer: (item: T) => React.ReactNode
  onClose: () => void
  /** Once it is gone from the screen: the caller says where focus goes. */
  onClosed: (item: T) => void
  children: (item: T) => React.ReactNode
}) {
  // The last record open: drawn while the sheet slides away.
  const [last, setLast] = React.useState(item)
  if (item !== undefined && item !== last) setLast(item)
  const shown = item ?? last
  return (
    <Sheet
      open={item !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {shown && (
        <SheetContent
          className="w-full overflow-y-auto sm:max-w-xl"
          // The record is read first: the first control may well be Delete.
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onClosed(shown)
          }}
        >
          <SheetHeader>
            <SheetDescription className="text-[13px] text-muted-foreground">
              {description(shown)}
            </SheetDescription>
            <SheetTitle className="text-[17px] leading-snug break-words">{title(shown)}</SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-6 px-[22px] pb-4">{children(shown)}</div>
          <SheetFooter className="sticky bottom-0 flex-row flex-wrap justify-end bg-surface">
            {footer(shown)}
          </SheetFooter>
        </SheetContent>
      )}
    </Sheet>
  )
}

/** One part of the record: a quiet heading, then what it holds. */
export function SheetField({ label, children }: { label: string; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1.5">
      <h3 id={id} className="m-0 text-[13px] font-medium text-muted-foreground">
        {label}
      </h3>
      <div className="text-[14px] break-words whitespace-pre-line text-foreground">{children}</div>
    </section>
  )
}
