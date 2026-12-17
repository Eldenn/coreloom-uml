import type { StoredAction, StoredChange } from '#app/assistant/constants/assistant'
import type AssistantConversation from '#app/assistant/models/assistant-conversation'
import type AssistantMessage from '#app/assistant/models/assistant-message'
import type {
  ActionOutput,
  ChangeOutput,
  ConversationOutput,
  ListedConversationOutput,
  MessageOutput,
} from '#app/assistant/validators/assistant-output'

export function serializeConversation(conversation: AssistantConversation): ConversationOutput {
  return {
    id: conversation.id,
    title: conversation.title,
    createdAt: conversation.createdAt.toISO() ?? '',
    updatedAt: conversation.updatedAt.toISO() ?? '',
  }
}

/** A conversation of the list, with the passage its search found (`$extras.excerpt`). */
export function serializeListedConversation(
  conversation: AssistantConversation,
): ListedConversationOutput {
  const excerpt: unknown = conversation.$extras.excerpt
  return {
    ...serializeConversation(conversation),
    excerpt: typeof excerpt === 'string' ? excerpt : null,
  }
}

export function serializeMessage(message: AssistantMessage): MessageOutput {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    architectureId: message.architectureId ?? null,
    fileName: message.fileName ?? null,
    changes: message.changes?.map(serializeChange) ?? null,
    proposals: message.proposals ?? null,
    actions: message.actions?.map(serializeAction) ?? null,
    createdAt: message.createdAt.toISO() ?? '',
  }
}

export function serializeChange(
  {
    baseTitle: _title,
    baseFormat: _format,
    baseKind: _kind,
    position: _position,
    ...change
  }: StoredChange,
  index: number,
): ChangeOutput {
  return { ...change, index }
}

/** Actions stored before `impact`, `before` and `projects` existed answer them as null. */
export function serializeAction(action: StoredAction, index: number): ActionOutput {
  return {
    ...action,
    impact: action.impact ?? null,
    before: action.before ?? null,
    projects: action.projects ?? null,
    index,
  }
}
