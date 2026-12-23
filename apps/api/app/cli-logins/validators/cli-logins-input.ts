import vine from '@vinejs/vine'
import {
  CLI_LOGIN_CLIENT_MAX_LENGTH,
  GIT_EMAIL_MAX_LENGTH,
  GIT_IDENTITY_PATTERN,
  GIT_NAME_MAX_LENGTH,
  PROJECT_ID_MAX,
  USER_CODE_PATTERN,
} from '#app/cli-logins/constants/cli-login'

/**
 * `POST /cli/logins` — the CLI names the machine it runs on, shown to the owner. `github` asks for
 * a key that only gets GitHub tokens, for this project: unproven until its owner approves.
 */
export const startCliLoginInput = vine.create(
  vine.object({
    client: vine.string().trim().minLength(1).maxLength(CLI_LOGIN_CLIENT_MAX_LENGTH),
    github: vine
      .object({ projectId: vine.number().withoutDecimals().range([1, PROJECT_ID_MAX]) })
      .optional(),
  }),
)

/** `POST /cli/logins/collect` — the device code the CLI got, and only it. */
export const collectCliLoginInput = vine.create(
  vine.object({ deviceCode: vine.string().minLength(1).maxLength(100) }),
)

/**
 * `PUT /cli/logins/:userCode` — the owner's answer; `write` adds the write ability to `read`, and
 * `github` is what a GitHub login asks for: a repository, and the identity its commits carry.
 */
export const answerCliLoginInput = vine.create(
  vine.object({
    approved: vine.boolean(),
    write: vine.boolean().optional(),
    github: vine
      .object({
        repositoryId: vine.number().withoutDecimals().positive(),
        gitName: vine
          .string()
          .trim()
          .regex(GIT_IDENTITY_PATTERN)
          .minLength(1)
          .maxLength(GIT_NAME_MAX_LENGTH),
        gitEmail: vine
          .string()
          .trim()
          .regex(GIT_IDENTITY_PATTERN)
          .email()
          .maxLength(GIT_EMAIL_MAX_LENGTH),
      })
      .optional(),
  }),
)

/** A user code as the page sends it (upper case, a dash in the middle). */
export function isUserCode(value: unknown): value is string {
  return typeof value === 'string' && USER_CODE_PATTERN.test(value)
}
