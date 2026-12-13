import { test } from '@japa/runner'
import { failProcess } from '#app/shared/process/fail-process'

test.group('failProcess', (group) => {
  let exitCode: typeof process.exitCode
  group.each.setup(() => {
    exitCode = process.exitCode
    return () => {
      process.exitCode = exitCode
    }
  })

  test('prints the error and sets a non-zero exit code', async ({ assert }) => {
    const error = new Error('cannot start')
    const printed: unknown[] = []
    process.exitCode = 0

    await failProcess(error, async (value) => {
      printed.push(value)
    })

    assert.equal(process.exitCode, 1)
    assert.deepEqual(printed, [error])
  })

  test('the exit code is set even when printing fails', async ({ assert }) => {
    process.exitCode = 0

    await assert.rejects(() =>
      failProcess(new Error('cannot start'), async () => {
        throw new Error('cannot print')
      }),
    )

    assert.equal(process.exitCode, 1)
  })
})
