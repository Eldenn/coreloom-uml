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
    // Fills the page under the header (the shell's gutters taken back): only the list and the
    // messages scroll, never the page.
    <div className="-mx-4 -mb-8 flex h-[calc(100svh-3.5rem)] min-h-0 overflow-hidden first:-mt-8 max-md:flex-col md:-mx-8">
      <ConversationList className="border-border-subtle max-md:max-h-56 max-md:border-b md:w-72 md:shrink-0 md:border-r" />
      <AssistantPanel picker={false} />
    </div>
  )
}
