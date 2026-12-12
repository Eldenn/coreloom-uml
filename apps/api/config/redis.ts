import { defineConfig } from '@adonisjs/redis'
import env from '#start/env'

/**
 * Redis backs the BullMQ job queue (see `config/queue.ts`). A single `main`
 * connection is enough; `@nemoventures/adonis-jobs` shares it across queues
 * (`useSharedConnection: true`). `maxRetriesPerRequest: null` is required by
 * BullMQ for its blocking commands.
 */
const redisConfig = defineConfig({
  connection: 'main',

  connections: {
    main: {
      host: env.get('REDIS_HOST'),
      port: env.get('REDIS_PORT'),
      password: env.get('REDIS_PASSWORD', ''),
      db: 0,
      keyPrefix: '',
      // Never give up: a process that stops reconnecting stays alive without Redis,
      // so a worker started before Redis answers would wait on its queue forever.
      retryStrategy(times) {
        return Math.min(times * 50, 2000)
      },
      maxRetriesPerRequest: null,
    },
  },
})

export default redisConfig

declare module '@adonisjs/redis/types' {
  export interface RedisConnections extends InferConnections<typeof redisConfig> {}
}
