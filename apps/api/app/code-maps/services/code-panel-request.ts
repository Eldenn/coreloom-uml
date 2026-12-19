import type { HttpContext } from '@adonisjs/core/http'
import { CODE_PANEL_CLIENT_HEADER } from '#app/code-maps/constants/code-map'

/**
 * True for a code panel read as the web makes it: with the session (an API token, whatever its
 * abilities, is refused), carrying `CODE_PANEL_CLIENT_HEADER` (which a page of another site
 * cannot send without a CORS preflight only the web's origins pass), and, when the browser says
 * where the answer goes (`Sec-Fetch-Dest`), a `fetch` (`empty`), never an image, a script or a
 * frame. Anything else reads 404, spends none of the user's budget, starts no sandbox and reads
 * no map: the session cookie is sent cross-site (`SameSite=None` outside development).
 */
export function isCodePanelRequest({ auth, request }: Pick<HttpContext, 'auth' | 'request'>) {
  if (auth.authenticatedViaGuard !== 'web') return false
  if (request.header(CODE_PANEL_CLIENT_HEADER.name) !== CODE_PANEL_CLIENT_HEADER.value) return false
  const dest = request.header('sec-fetch-dest')
  return dest === undefined || dest === 'empty'
}
