import { readFile } from 'node:fs/promises'
import type { HttpContext } from '@adonisjs/core/http'
import { errors } from '@vinejs/vine'
import { ImportRefusal, importBundle } from '#app/transfers/services/import-bundle'
import { bundleInput, importInput } from '#app/transfers/validators/transfers-input'

const refused = (message: string) => ({ error: { message } })

export default class ImportsController {
  /**
   * `POST /imports`, a multipart `file`: an export file, whole or cut down to the items wanted.
   * Everything it holds is created as new work of the caller, or nothing is (422).
   */
  async store({ request, auth, response }: HttpContext) {
    const { file } = await request.validateUsing(importInput)
    if (!file.tmpPath) return response.unprocessableEntity(refused('The upload could not be read.'))

    let value: unknown
    try {
      value = JSON.parse(await readFile(file.tmpPath, 'utf8'))
    } catch {
      return response.unprocessableEntity(refused('The file is not JSON.'))
    }

    try {
      const bundle = await bundleInput.validate(value)
      return response.created({ imported: await importBundle(auth.getUserOrFail(), bundle) })
    } catch (error) {
      if (error instanceof ImportRefusal)
        return response.unprocessableEntity(refused(error.message))
      if (error instanceof errors.E_VALIDATION_ERROR) {
        const first = error.messages[0] as { field: string; message: string } | undefined
        return response.unprocessableEntity(
          refused(
            first
              ? `This is not an export file (${first.field}): ${first.message}`
              : 'This is not an export file.',
          ),
        )
      }
      throw error
    }
  }
}
