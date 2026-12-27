import { defineConfig } from '@coreloom-auth/adonis'
import { coreloomAuthSettings } from '#app/auth/services/coreloom-auth'
import { publicApiUrl } from '#app/shared/http/public-api-url'
import env from '#start/env'

const settings = coreloomAuthSettings()
const apiUrl = publicApiUrl()
if (settings && !apiUrl) throw new Error('Coreloom Auth needs API_URL, to send people back')

/** Undefined when the instance does not use Coreloom Auth. */
export default settings && apiUrl
  ? defineConfig({
      ...settings,
      apiUrl,
      webUrl: env.get('FRONTEND_URL'),
      async signIn({ auth }, identity) {
        const { coreloomAccount } = await import('#app/auth/services/coreloom-account')
        await auth.use('web').login(await coreloomAccount(identity))
      },
    })
  : undefined
