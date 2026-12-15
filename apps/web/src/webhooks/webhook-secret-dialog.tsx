// The signing secret, shown once: right after a webhook is added or its secret regenerated. The
// value lives in the section's state while this dialog is open and is dropped when it closes; it is
// never cached, stored or logged, and the API never answers it again.
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { SecretValue } from '@/components/ui/secret-value'
import { useT } from '@/lib/locale'

export interface ShownSecret {
  value: string
  /** Why it is shown: a new webhook, or a secret that replaced the previous one. */
  reason: 'created' | 'regenerated'
}

export function WebhookSecretDialog({
  secret,
  onClose,
  onCloseAutoFocus,
}: {
  secret: ShownSecret | null
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const t = useT().webhooks
  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        // A click beside the dialog must not lose a secret that is never shown again.
        onInteractOutside={(event) => {
          event.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.secretTitle}</DialogTitle>
          <DialogDescription>
            {secret?.reason === 'regenerated' ? t.secretRegenerated : t.secretCreated}
          </DialogDescription>
        </DialogHeader>
        {secret && (
          <SecretValue
            value={secret.value}
            label={t.secretLabel}
            visibleStart={6}
            className="w-full"
          />
        )}
        <DialogFooter>
          <Button onClick={onClose}>{t.secretDone}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
