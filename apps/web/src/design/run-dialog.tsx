// The settings of a run of the owner's model, in a dialog opened by the button that starts it. The
// dialog closes once the run is queued and stays open with the reason when the API refuses it.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

export function RunDialog({
  open,
  onOpenChange,
  action,
  title,
  description,
  ready,
  held,
  onStarted,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The words of the button that opens it. */
  action: string
  title: string
  description: string
  /** A provider is set: without one, the button leads to the settings. */
  ready: boolean
  /** A run of the project waits or runs: one at a time. */
  held: boolean
  /** Closed with the button now held: where focus goes instead. */
  onStarted: () => void
  children: React.ReactNode
}) {
  const buttonRef = React.useRef<HTMLButtonElement>(null)
  if (!ready)
    return (
      <Button variant="outline" size="sm" asChild>
        <Link to="/settings">{action}</Link>
      </Button>
    )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button ref={buttonRef} variant="outline" size="sm" disabled={held}>
          {action}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (buttonRef.current?.disabled) onStarted()
          else buttonRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-[13px]">{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** The dialog's last line, in sight whatever the length of the settings above it. */
export function RunDialogFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky -bottom-5 -mx-[22px] -mb-5 flex flex-wrap items-center justify-end gap-3 border-t border-border bg-surface px-[22px] py-3">
      {children}
    </div>
  )
}
