import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import type { DeprecatedSurface } from '#app/deprecated-calls/constants/deprecated-surface'
import DeprecatedApiCall from '#app/deprecated-calls/models/deprecated-api-call'
import type { DeprecatedCallsOutput } from '#app/deprecated-calls/validators/deprecated-calls-output'
import type User from '#app/users/models/user'

/*
 * Calls to deprecated surfaces, counted per account: one atomic upsert per call, nothing of the
 * call kept. Counting never fails the call it counts.
 */

/** Adds one call of `user` to `surface`. Logs and goes on when the database refuses. */
export async function countDeprecatedCall(user: User, surface: DeprecatedSurface): Promise<void> {
  try {
    await db.rawQuery(
      `insert into deprecated_api_calls (user_id, surface, calls, last_called_at, created_at, updated_at)
       values (?, ?, 1, now(), now(), now())
       on conflict (user_id, surface)
       do update set calls = deprecated_api_calls.calls + 1, last_called_at = now(), updated_at = now()`,
      [user.id, surface],
    )
  } catch (error) {
    logger.warn(
      { userId: user.id, surface, error: error instanceof Error ? error.name : 'unknown' },
      'deprecated call not counted',
    )
  }
}

/** The calls `user` made to deprecated surfaces, the latest first. */
export async function accountDeprecatedCalls(user: User): Promise<DeprecatedCallsOutput> {
  const rows = await DeprecatedApiCall.query()
    .where('userId', user.id)
    .orderBy('lastCalledAt', 'desc')
    .orderBy('id', 'asc')
  return {
    calls: rows.map((row) => ({
      surface: row.surface,
      calls: row.calls,
      lastCalledAt: row.lastCalledAt.toISO() ?? '',
    })),
  }
}
