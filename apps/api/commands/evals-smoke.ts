import { BaseCommand, flags } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Dev-only: runs path II of the convention tests on the configured E2B install with a scripted
 * model (no provider is ever called) and prints what happened. It checks the template is there
 * and has room, a built-in task's scripted solution runs in its sandbox and its work is captured,
 * the sandbox reaches no network, and the sweep removes a sandbox whose process died. Every
 * sandbox it opens is killed in a `finally`. Refuses to run in production.
 */
export default class EvalsSmoke extends BaseCommand {
  static commandName = 'evals:smoke'
  static description =
    'Dev only: run the convention tests harness on E2B with a scripted model (no provider call)'

  static options: CommandOptions = { startApp: true }

  @flags.boolean({ description: 'Check the sandbox reaches no network' })
  declare egress: boolean

  @flags.boolean({ description: 'Open one trial sandbox and hang in it until killed' })
  declare hang: boolean

  @flags.number({ description: 'Sweep the convention test sandboxes older than this (ms)' })
  declare sweepAge: number | undefined

  async run() {
    if (this.app.inProduction) {
      this.logger.error('evals:smoke is a development command')
      this.exitCode = 1
      return
    }
    const smoke = await import('#app/convention-evals/services/eval-smoke')
    if (this.sweepAge !== undefined) {
      const report = await smoke.sweepNow(this.sweepAge)
      this.logger.info(JSON.stringify(report))
      return
    }
    if (this.hang) {
      await smoke.hangInTrial((line) => this.logger.info(line))
      return
    }
    const template = await smoke.ensureEvalTemplate((line) => this.logger.info(line))
    this.logger.info(`template ${template}`)
    if (this.egress) {
      this.logger.info(JSON.stringify(await smoke.checkEgress()))
      return
    }
    this.logger.info(JSON.stringify(await smoke.runScriptedTrial()))
  }
}
