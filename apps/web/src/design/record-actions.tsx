// Edit and Delete of a record, in its side sheet; deleting asks first.
import { PencilIcon, Trash2Icon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'

export function RecordActions({
  name,
  deleteText,
  onEdit,
  onDelete,
}: {
  name: string
  deleteText: string
  onEdit: () => void
  onDelete: () => Promise<void>
}) {
  const t = useT()
  return (
    <>
      <Popconfirm
        title={t.design.deleteItem(name)}
        description={deleteText}
        confirmLabel={t.design.delete}
        cancelLabel={t.design.cancel}
        destructive
        align="end"
        onConfirm={async () => {
          try {
            await onDelete()
          } catch (error) {
            toast.error(getErrorMessage(error, t.design.failed))
          }
        }}
      >
        <Button variant="ghost" size="sm" aria-label={t.design.deleteItem(name)}>
          <Trash2Icon aria-hidden /> {t.design.delete}
        </Button>
      </Popconfirm>
      <Button variant="outline" size="sm" aria-label={t.design.editItem(name)} onClick={onEdit}>
        <PencilIcon aria-hidden /> {t.design.edit}
      </Button>
    </>
  )
}
