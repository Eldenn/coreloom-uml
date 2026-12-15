import { test } from '@japa/runner'
import {
  DUPLICATE_KEY,
  DUPLICATE_RELATION,
  uniqueViolationResult,
} from '#app/model/services/model-writes'
import { PgErrorCode } from '#app/shared/database/pg-error'

/** An error shaped like the one `pg` throws, with its SQLSTATE in `code`. */
function pgError(code: string): Error {
  return Object.assign(new Error('duplicate key value violates unique constraint'), { code })
}

test.group('Model writes: unique violations', () => {
  test('a unique violation reads as the duplicate problem of the write', ({ assert }) => {
    assert.deepEqual(uniqueViolationResult(pgError(PgErrorCode.UniqueViolation), DUPLICATE_KEY), {
      ok: false,
      reason: 'invalid',
      problems: [
        {
          code: 'duplicate_key',
          message: 'Another element of the model has this key.',
          severity: 'error',
        },
      ],
    })
    const relation = uniqueViolationResult(pgError(PgErrorCode.UniqueViolation), DUPLICATE_RELATION)
    assert.deepEqual(
      relation?.ok === false && relation.reason === 'invalid'
        ? relation.problems.map((problem) => problem.code)
        : [],
      ['duplicate_relation'],
    )
  })

  test('any other error is left to the caller', ({ assert }) => {
    assert.isNull(uniqueViolationResult(pgError(PgErrorCode.ForeignKeyViolation), DUPLICATE_KEY))
    assert.isNull(uniqueViolationResult(new Error('connection lost'), DUPLICATE_KEY))
    assert.isNull(uniqueViolationResult({ code: PgErrorCode.UniqueViolation }, DUPLICATE_KEY))
  })
})
