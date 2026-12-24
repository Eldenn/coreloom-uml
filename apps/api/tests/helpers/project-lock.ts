import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Project from '#app/projects/models/project'
import User from '#app/users/models/user'

/*
 * Writers of one project at once, each on a connection of its own: for tests outside the global
 * transaction, whose single connection could not show two transactions waiting for each other.
 */

/** An account and its project, committed: `cleanup` with `remove`, which takes all they hold. */
export async function committedProject(email: string) {
  const user = await User.create({ email, password: 'a-very-strong-passphrase' })
  const project = await Project.create({ userId: user.id, name: 'Shop', description: null })
  return { project, remove: () => user.delete() }
}

/** Resolves once `count` connections to the test database wait for a lock. */
async function lockWaiters(count: number) {
  for (let tries = 0; tries < 200; tries += 1) {
    const { rows } = await db.rawQuery(
      `select count(*)::int as total from pg_stat_activity
       where datname = current_database() and wait_event_type = 'Lock'`,
    )
    if (rows[0].total >= count) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Fewer than ${count} writers waited: the project was not locked`)
}

/**
 * Runs both writers while the project's row is held here, frees it once both wait for a lock (the
 * first one first in the queue), and answers their results.
 */
export function whileProjectLocked<First, Second>(
  projectId: number,
  first: () => Promise<First>,
  second: () => Promise<Second>,
): Promise<[First, Second]> {
  return whileLocked(
    (gate) => gate.from('projects').where('id', projectId).forUpdate().first(),
    first,
    second,
  )
}

/** As `whileProjectLocked`, with the lock `hold` takes held instead of the project's row. */
export async function whileLocked<First, Second>(
  hold: (gate: TransactionClientContract) => Promise<unknown>,
  first: () => Promise<First>,
  second: () => Promise<Second>,
): Promise<[First, Second]> {
  const gate = await db.transaction()
  await hold(gate)
  const free = async () => {
    try {
      await lockWaiters(2)
    } finally {
      await gate.commit()
    }
  }
  const [one, two] = await Promise.all([first(), lockWaiters(1).then(second), free()])
  return [one, two]
}
