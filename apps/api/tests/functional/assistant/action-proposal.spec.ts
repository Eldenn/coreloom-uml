import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { AssistantToolKind } from '@coreloom-uml/llm'
import { test } from '@japa/runner'
import { z } from 'zod'
import {
  type ActionContext,
  type AssistantAction,
  writeAction,
} from '#app/assistant/actions/action'
import { ASSISTANT_ACTIONS, actionTools } from '#app/assistant/actions/registry'
import { ActionStatus, AssistantRole, type StoredAction } from '#app/assistant/constants/assistant'
import AssistantConversation from '#app/assistant/models/assistant-conversation'
import AssistantMessage from '#app/assistant/models/assistant-message'
import { ActionDecision, answerAction } from '#app/assistant/services/assistant-actions'
import { RepositorySession } from '#app/assistant/services/repository-session'
import { updateFlag } from '#app/feature-flags/services/feature-flags'
import User from '#app/users/models/user'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

/*
 * `atProposal` runs once, when the model proposes a write, with the message's context; never when
 * the owner accepts it. Checked on a write action registered by this file only.
 */

const ON = { enabled: true, rollout: 100, rules: [] }
const NAME = 'test_at_proposal'
const PROVIDER = { kind: 'mistral', model: 'mistral-small-latest' } as const
let atProposalCalls = 0

const fake = writeAction({
  name: NAME,
  description: 'A write action of the tests only.',
  kind: AssistantToolKind.Write,
  input: z.object({ note: z.string(), provider: z.string().optional() }),
  subject: async () => null,
  // The card's state is read from the stored input: the provider `atProposal` added.
  before: async (input) => input.provider ?? null,
  atProposal: async (input, _user, context) => {
    atProposalCalls += 1
    if (input.note === 'refuse') return { problem: 'No passing proof for this task.' }
    return { input: { ...input, provider: `${context.provider.kind}/${context.provider.model}` } }
  },
  apply: async () => ({ deleted: true }),
})

async function setup(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  await updateFlag(FeatureFlagKey.DiagramAssistant, ON, user)
  await updateFlag(FeatureFlagKey.AssistantActions, ON, user)
  const conversation = await AssistantConversation.create({ userId: user.id, title: '' })
  return { user, conversation }
}

async function propose(user: User, conversationId: number, input: unknown) {
  const proposals: StoredAction[] = []
  const context: ActionContext = {
    conversationId,
    read: async () => '',
    repository: new RepositorySession(user, conversationId),
    web: { searches: 0 },
    provider: PROVIDER,
  }
  const tool = (await actionTools(user, proposals, context)).find((item) => item.name === NAME)
  if (!tool) throw new Error('the test action is not offered')
  return { answer: await tool.run(input), proposals }
}

test.group('Assistant actions - at proposal', (group) => {
  group.setup(() => {
    ;(ASSISTANT_ACTIONS as AssistantAction[]).push(fake)
    return () => {
      const actions = ASSISTANT_ACTIONS as AssistantAction[]
      actions.splice(actions.indexOf(fake), 1)
    }
  })
  group.each.setup(() => {
    atProposalCalls = 0
    return withDefaultFlags()
  })

  test('atProposal can refuse', async ({ assert }) => {
    const { user, conversation } = await setup('at-proposal-refuse@example.com')

    const { answer, proposals } = await propose(user, conversation.id, { note: 'refuse' })

    assert.equal(answer, 'No passing proof for this task.')
    assert.lengthOf(proposals, 0)
  })

  test('atProposal can enrich the stored input', async ({ assert }) => {
    const { user, conversation } = await setup('at-proposal-enrich@example.com')

    const { answer, proposals } = await propose(user, conversation.id, { note: 'plan' })

    assert.isNull(answer)
    assert.lengthOf(proposals, 1)
    assert.deepEqual(proposals[0]?.input, {
      note: 'plan',
      provider: 'mistral/mistral-small-latest',
    })
    // The card's state was read from the enriched input.
    assert.equal(proposals[0]?.before, 'mistral/mistral-small-latest')
  })

  test('accepting never calls atProposal', async ({ assert }) => {
    const { user, conversation } = await setup('at-proposal-accept@example.com')
    const { proposals } = await propose(user, conversation.id, { note: 'plan' })
    const message = await AssistantMessage.create({
      conversationId: conversation.id,
      role: AssistantRole.Assistant,
      content: 'Proposed.',
      actions: proposals,
    })
    atProposalCalls = 0

    const outcome = await answerAction(
      ActionDecision.Accept,
      { conversationId: conversation.id, messageId: message.id, index: 0 },
      user,
    )

    assert.equal(atProposalCalls, 0)
    assert.properties(outcome, ['action'])
    await message.refresh()
    assert.equal(message.actions?.[0]?.status, ActionStatus.Accepted)
  })
})
