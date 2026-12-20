import { Job } from '@nemoventures/adonis-jobs'
import type { BullJobsOptions } from '@nemoventures/adonis-jobs/types'
import { DRIFT_LIMITS } from '#app/architecture-proposals/constants/code-drift'
import { computeMapDrift } from '#app/architecture-proposals/services/code-drift'

/**
 * The architecture drift of a code map that just became ready, whatever its source (a GitHub
 * import, `map push`, an upload): `computeMapDrift` compares it with the project's base map, the
 * model and its code links, with a pure function, and stores the differences as a proposal with
 * `origin: code`. No model call, no sandbox, no source code. Its data hold the map's id only;
 * queued by `codeMapReady` on the default queue, one job per map (`driftJobId`). A run for a map
 * already proposed stores nothing, so a retry is harmless.
 */
export type ComputeArchitectureDriftJobData = {
  codeMapId: number
}

export default class ComputeArchitectureDriftJob extends Job<
  ComputeArchitectureDriftJobData,
  void
> {
  static options: BullJobsOptions = {
    attempts: DRIFT_LIMITS.attempts,
    backoff: { type: 'exponential', delay: DRIFT_LIMITS.backoffMs },
    removeOnComplete: 100,
    removeOnFail: 100,
  }

  async process(): Promise<void> {
    const started = performance.now()
    const run = await computeMapDrift(this.data.codeMapId)
    this.logger.info(
      {
        codeMapId: this.data.codeMapId,
        outcome: run.outcome,
        proposalId: run.proposalId ?? null,
        operations: run.operations ?? 0,
        truncated: run.truncated ?? 0,
        truncatedLost: run.truncatedLost ?? 0,
        durationMs: Math.round(performance.now() - started),
      },
      'architecture drift',
    )
  }
}
