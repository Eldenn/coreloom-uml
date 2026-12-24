/**
 * Telling linear work from quadratic work in a test, without measuring the machine: the same work
 * is timed at two sizes, and the ratio of the times is compared with the ratio of the sizes. A
 * CI runner may be several times slower than a laptop, but it slows both sizes about alike: for
 * sizes ×4 apart a linear walk takes about ×4, a quadratic one ×16.
 */

/**
 * The ratio a test allows for sizes ×4 apart: twice what linear work takes, half what quadratic
 * work takes.
 */
export const LINEAR_RATIO_FOR_X4 = 8

/** The processor time of this thread, in milliseconds: waiting for a busy processor is not in it. */
function cpuTime(): number {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}

/** The best of `repeats` timings of `run`, in milliseconds (the least disturbed by the machine). */
function bestTime(run: () => void, repeats: number): number {
  let best = Number.POSITIVE_INFINITY
  for (let i = 0; i < repeats; i += 1) {
    const started = cpuTime()
    run()
    best = Math.min(best, cpuTime() - started)
  }
  return best
}

/**
 * Below this, a timing is mostly noise (a garbage collection, a timer's grain): the small size's
 * time is read as at least this much, so a ratio is never made of two near-zero figures.
 */
const NOISE_FLOOR_MS = 5

/**
 * A busy machine also shares its memory, which slows the larger size more: a ratio over the limit
 * is measured again, up to this many times in all. Quadratic work is over it every time.
 */
const MAX_ROUNDS = 5

export type Growth = { small: number; large: number; ratio: number }

/**
 * Times `small` and `large` (the same work at two sizes; `small` once first, to warm the code
 * up), each the best of `repeats`, and answers both times and their ratio.
 */
export function growth(small: () => void, large: () => void, repeats = 3): Growth {
  small()
  let smallTime = Number.POSITIVE_INFINITY
  let largeTime = Number.POSITIVE_INFINITY
  let ratio = Number.POSITIVE_INFINITY
  for (let round = 0; round < MAX_ROUNDS && ratio >= LINEAR_RATIO_FOR_X4; round += 1) {
    smallTime = Math.min(smallTime, bestTime(small, repeats))
    largeTime = Math.min(largeTime, bestTime(large, repeats))
    ratio = largeTime / Math.max(smallTime, NOISE_FLOOR_MS)
  }
  return { small: smallTime, large: largeTime, ratio }
}
