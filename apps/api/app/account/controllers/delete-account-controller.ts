import type { HttpContext } from '@adonisjs/core/http'
import hash from '@adonisjs/core/services/hash'
import db from '@adonisjs/lucid/services/db'
import {
  deleteAccountInput,
  deleteCoreloomAccountInput,
} from '#app/account/validators/account-input'
import AssistantFile from '#app/assistant/models/assistant-file'
import AssistantSandbox from '#app/assistant/models/assistant-sandbox'
import { deleteConversationFileTexts } from '#app/assistant/services/conversation-files'
import { killSandboxes } from '#app/assistant/services/repository-session'
import { DEFAULT_ACCOUNT_MANAGED_MESSAGE } from '#app/auth/constants/default-account'
import { isCoreloomAuthEnabled } from '#app/auth/services/coreloom-auth'
import { isDefaultAccount } from '#app/auth/services/default-account'
import { deleteCodeMapFiles } from '#app/code-maps/services/code-map-storage'
import { deleteCodeMapRows } from '#app/code-maps/services/code-map-writes'
import { githubAppConfig } from '#app/github/services/github-app-config'
import { dropAuthorizationOf, revokeAuthorizations } from '#app/github/services/github-user-token'
import { forgetClaude } from '#app/llm-connections/services/claude-code-connections'
import Project from '#app/projects/models/project'
import {
  killReviewSandboxes,
  reviewSandboxesOf,
} from '#app/requirement-verdicts/services/requirement-review-session'
import { lockProjectVerdicts } from '#app/requirement-verdicts/services/requirement-verdicts'
import type User from '#app/users/models/user'

export default class DeleteAccountController {
  async handle({ request, auth, response }: HttpContext) {
    const user = auth.getUserOrFail()
    const refusal = await this.#refusal(request, user)

    if (refusal === 'managed') {
      return response.forbidden({ error: { message: DEFAULT_ACCOUNT_MANAGED_MESSAGE } })
    }
    if (refusal !== null) return response.badRequest({ error: { message: refusal } })

    // Read before anything is deleted: a failure here must not follow the deletion.
    const githubApp = await githubAppConfig()
    await auth.use('web').logout()
    const files = await AssistantFile.query().where('userId', user.id).select('storageKey')
    const sandboxes = await AssistantSandbox.query().where('userId', user.id)
    // The maps' file keys as their deletion saw them, in the transaction that deletes the user.
    const { codeMapFiles, reviewSandboxes, authorizations } = await db.transaction(async (trx) => {
      // Each project's verdict lock first, in id order, as a project's deletion takes it.
      const projects = await Project.query({ client: trx })
        .where('userId', user.id)
        .orderBy('id', 'asc')
        .select('id')
      for (const project of projects) await lockProjectVerdicts(project.id, trx)
      const keys = await deleteCodeMapRows(trx, (query) => query.where('user_id', user.id))
      const held = await reviewSandboxesOf({ userId: user.id }, trx)
      const github = await dropAuthorizationOf(trx, user)
      user.useTransaction(trx)
      await user.delete()
      return { codeMapFiles: keys, reviewSandboxes: held, authorizations: github }
    })
    // The Claude credentials live in a folder, code maps and the assistant's files in Drive, not
    // in rows: the cascade does not reach them; nor the sandboxes of the requirement reviews,
    // nor what the account authorized on GitHub, ended last: GitHub may be slow to answer.
    try {
      await forgetClaude(user)
      await deleteCodeMapFiles(codeMapFiles)
      await deleteConversationFileTexts(files.map((file) => file.storageKey))
      await killSandboxes(sandboxes)
      await killReviewSandboxes(reviewSandboxes)
    } finally {
      // Whatever failed above: the rows are gone, so nothing could end it later.
      await revokeAuthorizations(githubApp, authorizations)
    }

    return response.noContent()
  }

  /** Why the account stays, or null once its owner confirmed. */
  async #refusal(request: HttpContext['request'], user: User): Promise<string | null> {
    if (isCoreloomAuthEnabled()) {
      const { email } = await request.validateUsing(deleteCoreloomAccountInput)
      return email === user.email.toLowerCase() ? null : 'This is not the email of your account.'
    }
    const { password } = await request.validateUsing(deleteAccountInput)
    // It would be recreated on the next deploy anyway.
    if (isDefaultAccount(user)) return 'managed'
    return (await hash.verify(user.password, password)) ? null : 'Your password is incorrect.'
  }
}
