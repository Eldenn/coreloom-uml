// The account's conversations on the chat page: a search of their titles and messages, which one
// is open, and deleting the ticked ones at once. The open one is the floating chat's too.
import { PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popconfirm } from '@/components/ui/popconfirm'
import { toast } from '@/components/ui/sonner'
import { useConversations, useCreateConversation, useDeleteConversation } from '@/lib/assistant'
import { useAssistant } from '@/lib/assistant-context'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

/** How long after the last key a search is sent. */
const SEARCH_DELAY_MS = 250

export function ConversationList({ className }: { className?: string }) {
  const t = useT().assistant
  const [typed, setTyped] = React.useState('')
  const [search, setSearch] = React.useState('')
  React.useEffect(() => {
    const id = setTimeout(() => {
      setSearch(typed.trim())
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(id)
    }
  }, [typed])
  const list = useConversations(search)
  const conversations = list.data?.pages.flatMap((page) => page.data) ?? []
  const total = list.data?.pages.at(-1)?.meta.total ?? 0
  const { conversationId: chosen, showConversation } = useAssistant()
  // With none chosen the panel opens the newest one: the same here, whatever the search shows.
  const newest = useConversations().data?.pages.at(0)?.data.at(0)?.id
  const open = chosen ?? newest
  const [ticked, setTicked] = React.useState<ReadonlySet<number>>(() => new Set())
  // Only what is on screen is ever deleted: one ticked under another search, or deleted since
  // from the panel, does not count.
  const selected = conversations.filter((c) => ticked.has(c.id)).map((c) => c.id)
  const create = useCreateConversation()
  const remove = useDeleteConversation()

  const tick = (id: number, on: boolean) => {
    setTicked((before) => {
      const next = new Set(before)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }
  const deleteTicked = async () => {
    const ids = selected
    const results = await Promise.allSettled(ids.map((id) => remove.mutateAsync(id)))
    const kept = ids.filter((_, index) => results[index]?.status === 'rejected')
    setTicked(new Set(kept))
    if (chosen !== null && ids.includes(chosen) && !kept.includes(chosen)) showConversation(null)
    if (kept.length > 0) toast.error(t.deleteSelectedFailed(kept.length))
  }

  return (
    <aside className={cn('flex min-h-0 flex-col', className)} aria-label={t.conversations}>
      <div className="flex flex-col gap-2 border-b border-border p-3">
        <Input
          type="search"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value)
          }}
          placeholder={t.searchConversations}
          aria-label={t.searchConversations}
        />
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={create.isPending}
            onClick={() => {
              create.mutate(undefined, {
                onSuccess: ({ conversation }) => {
                  showConversation(conversation.id)
                },
                onError: (error) => toast.error(getErrorMessage(error, t.actionFailed)),
              })
            }}
          >
            <PlusIcon /> {t.newConversation}
          </Button>
          {selected.length > 0 && (
            <Popconfirm
              title={t.deleteSelectedConfirm(selected.length)}
              description={t.deleteSelectedHint}
              confirmLabel={t.delete}
              destructive
              onConfirm={deleteTicked}
            >
              <Button size="sm" variant="ghost" className="ml-auto">
                <Trash2Icon /> {t.deleteSelected(selected.length)}
              </Button>
            </Popconfirm>
          )}
        </div>
      </div>
      <ul className="m-0 flex min-h-0 flex-1 list-none flex-col gap-0.5 overflow-y-auto p-2">
        {conversations.map((c) => {
          const title = c.title || t.untitled
          return (
            <li
              key={c.id}
              className={cn(
                'flex items-start gap-2 rounded-md px-2 py-1.5',
                c.id === open ? 'bg-secondary' : 'hover:bg-secondary/60',
              )}
            >
              <Checkbox
                className="mt-0.5"
                aria-label={t.selectConversation(title)}
                checked={ticked.has(c.id)}
                onCheckedChange={(on) => {
                  tick(c.id, on === true)
                }}
              />
              <button
                type="button"
                aria-current={c.id === open ? 'true' : undefined}
                className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-sm border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
                onClick={() => {
                  showConversation(c.id)
                }}
              >
                <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
                {c.excerpt !== null && (
                  <span className="line-clamp-2 text-[12px] break-words text-muted-foreground">
                    {c.excerpt}
                  </span>
                )}
              </button>
            </li>
          )
        })}
        {!list.isPending && conversations.length === 0 && search !== '' && (
          <li className="p-2 text-[13px] text-muted-foreground">{t.noConversationFound}</li>
        )}
        {list.hasNextPage && (
          <li className="flex flex-wrap items-center gap-2 p-2 text-[12px] text-muted-foreground">
            {t.shownOf(conversations.length, total)}
            <Button
              size="sm"
              variant="link"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t.loadMore}
            </Button>
          </li>
        )}
      </ul>
    </aside>
  )
}
