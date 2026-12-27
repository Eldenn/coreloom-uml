import CoreloomAuthProvider from '@coreloom-auth/adonis/provider'

/** The provider of Coreloom Auth, asleep in an instance that does not use it. */
export default class OptionalCoreloomAuthProvider extends CoreloomAuthProvider {
  override async start(): Promise<void> {
    // Loaded late: the environment is only read once the providers are registered.
    const { isCoreloomAuthEnabled } = await import('#app/auth/services/coreloom-auth')
    if (isCoreloomAuthEnabled()) await super.start()
  }
}
