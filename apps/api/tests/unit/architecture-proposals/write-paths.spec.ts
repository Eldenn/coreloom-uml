import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import app from '@adonisjs/core/services/app'
import { test } from '@japa/runner'

/*
 * One write path per thing written: the proposals' code writes the model only through
 * `model-writes.ts` (and `deleteRelationEverywhere`), and a view only after `syncView` in the same
 * function. ES modules cannot be spied on, so this reads the domain's sources instead (the plan
 * asked for spies on the calls). Its limits: it reads text, so a write through a helper of another
 * domain, or a name built at run time, gets past it; the functional specs of
 * `tests/functional/architecture-proposals/` check what an accept writes, and this only keeps
 * a direct write to the model's tables or a view save without `syncView` out of the domain.
 */

const DOMAIN = app.makePath('app/architecture-proposals')

function sources(folder: string): { path: string; text: string }[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sources(path)
    return entry.name.endsWith('.ts') ? [{ path, text: readFileSync(path, 'utf8') }] : []
  })
}

test.group('Architecture proposals - write paths', () => {
  test('never write the model tables but through model-writes.ts', ({ assert }) => {
    for (const { path, text } of sources(DOMAIN)) {
      assert.notMatch(
        text,
        /^import (?!type )[^\n]*from '#app\/model\/models\/model-(element|relation)'/m,
        path,
      )
      assert.notMatch(text, /'model_(elements|relations)'/, path)
      assert.notMatch(text, /\b(ModelElement|ModelRelation)\.(create|createMany|query)\b/, path)
    }
  })

  test('save a view only after syncView, and index it', ({ assert }) => {
    for (const { path, text } of sources(DOMAIN)) {
      assert.notMatch(text, /Diagram\.(create|createMany)\b/, path)
      assert.notMatch(text, /from\('diagrams'\)/, path)
      const saves = [...text.matchAll(/diagram\.save\(\)/g)]
      if (!saves.length) continue
      const body = text.slice(text.indexOf('async function writeView'))
      const synced = body.indexOf('syncView(')
      const saved = body.indexOf('diagram.save()')
      const indexed = body.indexOf('indexViews(')
      assert.isAbove(synced, -1, path)
      assert.isBelow(synced, saved, `${path}: syncView before the save`)
      assert.isAbove(indexed, saved, `${path}: indexViews after the save`)
      assert.lengthOf(saves, 1, `${path}: one save of a view, in writeView`)
    }
  })
})
