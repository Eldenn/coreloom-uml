import vine from '@vinejs/vine'
import { CLI_LOGIN_CLIENT_MAX_LENGTH, USER_CODE_PATTERN } from '#app/cli-logins/constants/cli-login'

/** `POST /cli/logins` — the CLI names the machine it runs on, shown to the owner. */
export const startCliLoginInput = vine.create(
  vine.object({
    client: vine.string().trim().minLength(1).maxLength(CLI_LOGIN_CLIENT_MAX_LENGTH),
  }),
)

/** `POST /cli/logins/collect` — the device code the CLI got, and only it. */
export const collectCliLoginInput = vine.create(
  vine.object({ deviceCode: vine.string().minLength(1).maxLength(100) }),
)

/** `PUT /cli/logins/:userCode` — the owner's answer; `write` adds the write ability to `read`. */
export const answerCliLoginInput = vine.create(
  vine.object({ approved: vine.boolean(), write: vine.boolean().optional() }),
)

/** A user code as the page sends it (upper case, a dash in the middle). */
export function isUserCode(value: unknown): value is string {
  return typeof value === 'string' && USER_CODE_PATTERN.test(value)
}
