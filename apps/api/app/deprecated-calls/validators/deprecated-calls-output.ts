import type { DeprecatedSurface } from '#app/deprecated-calls/constants/deprecated-surface'

export type DeprecatedCallOutput = {
  surface: DeprecatedSurface
  calls: number
  lastCalledAt: string
}

/** `GET /account/deprecated-calls`: the caller's calls to deprecated surfaces, newest first. */
export type DeprecatedCallsOutput = {
  calls: DeprecatedCallOutput[]
}
