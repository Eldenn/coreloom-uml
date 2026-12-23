// "New diagram" in the architecture editor: a C4 view starts empty in an architecture linked to
// the project's model, so that the next save adds no example box to it, and from the example
// elsewhere.
import { expect, type Page, test } from '@playwright/test'

import type { ArchitectureDetail } from '../src/lib/architectures'
import type { ProjectModel } from '../src/lib/model'
import { architecture, ARCHITECTURE_ID, PROJECT_ID } from './fixtures/code-graph'
import { openWorkspace } from './support/workspace'

type Diagram = ArchitectureDetail['diagrams'][number]

const emptyModel: ProjectModel = { modelRevision: 1, elements: [], relations: [] }

const view: Diagram = {
  id: 902,
  title: 'Containers',
  kind: 'c4',
  format: 'mermaid',
  content: {
    kind: 'c4',
    level: 'context',
    elements: [{ id: 'shop', kind: 'system', label: 'Shop' }],
    relations: [],
  },
  position: 0,
  version: 1,
  modelRevision: null,
  updatedAt: '2026-12-10T09:00:00.000Z',
}

/** Opens the editor on a C4 view that holds one box, and keeps the content of each save. */
async function openEditor(page: Page, modelLinked: boolean) {
  const saved: unknown[] = []
  const diagram: Diagram = { ...view, modelRevision: modelLinked ? 1 : null }
  const api = await openWorkspace(page, { flags: ['architecture-model', 'code-graph'] })
  api
    .on('GET', `/architectures/${String(ARCHITECTURE_ID)}`, {
      body: { architecture: { ...architecture, modelLinked, diagrams: [diagram] } },
    })
    .on('GET', `/projects/${String(PROJECT_ID)}/model`, { body: emptyModel })
    .on('PATCH', `/architectures/${String(ARCHITECTURE_ID)}/diagrams/902`, (_url, request) => {
      const { content } = request.postDataJSON() as { content: Diagram['content'] }
      saved.push(content)
      return { body: { diagram: { ...diagram, content, version: 2 } } }
    })
  await page.goto(`/architectures/${String(ARCHITECTURE_ID)}?diagram=902`)
  await expect(page.locator('.react-flow__node[data-id="shop"]')).toBeVisible()
  return saved
}

async function startC4(page: Page) {
  await page.getByRole('button', { name: 'New diagram' }).click()
  await page.getByRole('menuitem', { name: 'C4 diagram' }).click()
}

test('starts a C4 view empty in an architecture linked to the model', async ({ page }) => {
  const saved = await openEditor(page, true)
  await startC4(page)
  await expect.poll(() => saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ kind: 'c4', elements: [] })
  await expect(page.locator('.react-flow__node')).toHaveCount(0)
})

test('keeps the example in an architecture outside the model', async ({ page }) => {
  const saved = await openEditor(page, false)
  await startC4(page)
  await expect.poll(() => saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ elements: [{ id: 'user' }, { id: 'app' }] })
})
