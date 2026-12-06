import redis from '@adonisjs/redis/services/main'
import { TOOLS_REFRESH_LOCK_SECONDS } from '#app/tools/constants/tool'

const KEY = 'tools:refresh:asked'

/**
 * Takes the one slot of a registry read the admin asks for: false while one asked earlier has not
 * ended. `RefreshToolsJob` gives it back when it ends; the key ends by itself otherwise.
 */
export async function acquireToolsRefresh(): Promise<boolean> {
  return (await redis.set(KEY, '1', 'EX', TOOLS_REFRESH_LOCK_SECONDS, 'NX')) === 'OK'
}

export async function releaseToolsRefresh(): Promise<void> {
  await redis.del(KEY)
}
