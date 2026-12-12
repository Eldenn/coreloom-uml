// The assistant on a page of its own: the conversations on one side (searched, opened, deleted
// several at once), the open one on the other, the same panel as the floating chat. Behind
// `diagram-assistant`, like it.
import { createFileRoute } from '@tanstack/react-router'

import { ConversationList } from '@/assistant/assistant-conversation-list'
import { AssistantPanel } from '@/assistant/assistant-panel'
import { useFeature } from '@/lib/feature-flags'

export const Route = createFileRoute('/_authed/chat')({
  staticData: { crumb: (t) => t.nav.chat, fullWidth: true },
  component: ChatPage,
})

function ChatPage() {
  if (!useFeature('diagram-assistant')) return null
  return (
    <div className="flex h-[calc(100svh-7.5rem)] min-h-0 overflow-hidden rounded-lg border border-border bg-card max-md:flex-col">
      <ConversationList className="border-border max-md:max-h-56 max-md:border-b md:w-80 md:shrink-0 md:border-r" />
      <AssistantPanel picker={false} />
    </div>
  )
}
