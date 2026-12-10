/**
 * The kept tasks of a configuration as the Tests tab lists them: each with its rule and its state,
 * the ones not retired first, never a file of a task, and only to the configuration's owner.
 */
import db from '@adonisjs/lucid/services/db'
import { test } from '@japa/runner'
import AgentConfig from '#app/agent-configs/models/agent-config'
import { storeTasks } from '#app/convention-evals/services/task-store'
import type { ConventionKeptTaskListOutput } from '#app/convention-evals/validators/convention-evals-output'
import { json, makeConfig, makeUser, readyTask, turnOn } from '#tests/helpers/convention-evals'
import { withDefaultFlags } from '#tests/helpers/feature-flags'

test.group('Convention tests - the kept tasks', (group) => {
  group.each.setup(() => withDefaultFlags())

  test('lists the caller’s tasks with their states, retired last', async ({ client, assert }) => {
    const user = await makeUser()
    await turnOn(user)
    const configId = await makeConfig(client, user, 'both')
    const config = await AgentConfig.findOrFail(configId)
    const commits = readyTask('git.commit-messages', 'conventional')
    const pnpm = readyTask('tooling.package-manager', 'pnpm')
    await db.transaction((trx) => storeTasks(config, [commits, pnpm], trx))
    // Kept again: the first version is retired.
    await db.transaction((trx) =>
      storeTasks(config, [{ ...commits, followed: 'The subject is typed.' }], trx),
    )
    // pnpm no longer held: its task reads `rule_gone`.
    ;(
      await client
        .put(`/agent-configs/${configId}/ready-rules/tooling.package-manager`)
        .headers(json)
        .loginAs(user)
        .json({ rules: [] })
    ).assertStatus(200)

    const response = await client
      .get(`/agent-configs/${configId}/evals/tasks`)
      .qs({ perPage: 30 })
      .headers(json)
      .loginAs(user)
    response.assertStatus(200)
    const body = response.body() as ConventionKeptTaskListOutput
    assert.equal(body.meta.total, 3)
    assert.deepEqual(
      body.data.map((task) => [task.slug, task.state, task.followed]),
      [
        ['tooling-package-manager-pnpm', 'rule_gone', null],
        ['git-commit-messages-conventional', 'active', 'The subject is typed.'],
        ['git-commit-messages-conventional', 'retired', null],
      ],
    )
    assert.deepEqual(body.data[1]?.rule, {
      slot: 'git.commit-messages',
      rule: 'conventional',
      text: null,
    })
    assert.equal(body.data[1]?.instruction, commits.instruction)
    assert.notInclude(JSON.stringify(body), 'export const sum')

    const intruder = await makeUser()
    await turnOn(intruder)
    ;(
      await client.get(`/agent-configs/${configId}/evals/tasks`).headers(json).loginAs(intruder)
    ).assertStatus(404)
  })
})
