// The card of a convention test plan: every task in full, its proof, the kept tasks and the run.
import { describe, expect, it } from 'vitest'

import { actionDomain, actionRows, conventionPlan, conventionRun } from './assistant-actions'

const rows = (name: string, input: Record<string, unknown>, subject: string | null = null) =>
  actionRows({ name, input, subject, before: null })

describe('a convention test plan', () => {
  const proof = {
    holds: true,
    untouched: 'fail',
    reference: {
      success: { verdict: 'pass', reason: 'ok' },
      compliance: { verdict: 'pass', reason: 'ok' },
    },
    violation: {
      success: { verdict: 'pass', reason: 'ok' },
      compliance: { verdict: 'fail', reason: 'broke it' },
    },
    problem: null,
  }
  const task = {
    id: 'verb-names',
    rule: { kind: 'own', ruleId: 7 },
    polarity: 'applies',
    instruction: 'Add a function that doubles a number.',
    files: { 'src/math.js': 'export const half = (n) => n / 2\n', 'README.md': '# Math\n' },
    success: 'grep -q double src/math.js',
    compliance: 'grep -qE "^export const [a-z]+[A-Z]" src/math.js',
    reference: 'echo reference',
    violation: 'echo violation',
  }
  const input = {
    agentConfigId: 3,
    tasks: [task, { ...task, id: 'sum', rule: { kind: 'ready', slot: 'git.x', rule: 'y' } }],
    keep: [12],
    provider: { kind: 'mistral', model: 'mistral-small-2603' },
    proofs: { abc: proof },
    shown: {
      trials: 18,
      estimate: { lowUsd: 0.2, highUsd: 0.6 },
      capUsd: 5,
      maxTokens: 1000,
      proofs: { 'verb-names': proof },
      kept: [
        {
          id: 12,
          slug: 'fix-product',
          rule: { slot: 'own', rule: '7' },
          instruction: 'Fix the product.',
          proof,
        },
      ],
      ownRules: { '7': 'Name every exported function with a verb.' },
    },
  }

  it('shows every task in full, its proof, the kept tasks and the run', () => {
    const plan = conventionPlan(input)
    expect(plan.provider).toEqual({ kind: 'mistral', model: 'mistral-small-2603' })
    expect(plan.run).toEqual({
      trials: 18,
      estimate: { lowUsd: 0.2, highUsd: 0.6 },
      capUsd: 5,
      maxTokens: 1000,
    })
    expect(plan.tasks[0]).toEqual({
      id: 'verb-names',
      rule: { kind: 'own', text: 'Name every exported function with a verb.' },
      instruction: 'Add a function that doubles a number.',
      files: [
        { path: 'src/math.js', content: 'export const half = (n) => n / 2\n' },
        { path: 'README.md', content: '# Math\n' },
      ],
      scripts: {
        success: task.success,
        compliance: task.compliance,
        reference: task.reference,
        violation: task.violation,
      },
      proof,
    })
    expect(plan.tasks[1]?.rule).toEqual({ kind: 'ready', slot: 'git.x', rule: 'y' })
    expect(plan.tasks[1]?.proof).toBeNull()
    expect(plan.kept).toEqual([
      {
        id: 12,
        slug: 'fix-product',
        rule: { kind: 'own', text: 'Name every exported function with a verb.' },
        instruction: 'Fix the product.',
        proof,
      },
    ])
    expect(rows('plan_convention_test', input, 'Storefront')).toEqual([
      { label: 'in', value: 'Storefront' },
      { label: 'provider', value: 'mistral · mistral-small-2603' },
    ])
  })

  it('reads a card proposed before the server kept what it shows', () => {
    const { shown: _shown, ...older } = input
    const plan = conventionPlan(older)
    expect(plan.run).toBeNull()
    expect(plan.kept).toEqual([])
    expect(plan.tasks[0]?.rule).toEqual({ kind: 'own', text: null })
    expect(plan.tasks[0]?.proof).toBeNull()
  })

  it('shows the cap the run takes now, as the card refreshed by the server holds it', () => {
    const before = JSON.stringify({ capUsd: 15, state: 'abc' })
    expect(conventionPlan(input, before).run?.capUsd).toBe(15)
    // A hash alone (no cap in clear): the cap kept at proposal.
    expect(conventionPlan(input, 'abc').run?.capUsd).toBe(5)
  })

  it('a task that does not read makes the whole plan unreadable', () => {
    const plan = conventionPlan({ ...input, tasks: [task, { ...task, files: 'not files' }] })
    expect(plan.readable).toBe(false)
    expect(plan.tasks).toEqual([])
    expect(conventionPlan(input).readable).toBe(true)
  })

  it('a rerun names its tasks, or every active one', () => {
    expect(rows('rerun_convention_test', { agentConfigId: 3 }, 'Storefront')).toEqual([
      { label: 'in', value: 'Storefront' },
      { label: 'tasks', value: '' },
    ])
    expect(rows('rerun_convention_test', { taskIds: [4, 5] }, 'Storefront')[1]).toEqual({
      label: 'tasks',
      value: '#4, #5',
    })
    expect(actionDomain('retire_convention_task')).toBe('agent-config')
  })

  it('a rerun shows what it would run and cost, with the cap the run takes now', () => {
    const shown = { trials: 12, estimate: { lowUsd: 0.1, highUsd: 0.3 }, capUsd: 5, maxTokens: 900 }
    expect(conventionRun({ agentConfigId: 3, shown })).toEqual(shown)
    expect(conventionRun({ shown }, JSON.stringify({ capUsd: 15, state: 'abc' }))?.capUsd).toBe(15)
    // Proposed before the server kept it, or not readable: nothing to show.
    expect(conventionRun({ agentConfigId: 3 })).toBeNull()
    expect(conventionRun({ shown: { trials: 'many' } })).toBeNull()
  })
})
