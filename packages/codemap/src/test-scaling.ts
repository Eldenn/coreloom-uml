/**
 * Telling linear work from quadratic work in a test, without measuring the machine: the same work
 * is timed at two sizes, and the ratio of the times is compared with the ratio of the sizes. A
 * CI runner may be several times slower than a laptop, and runs packages in parallel, but it
 * slows both sizes alike: for sizes ×4 apart a linear walk takes about ×4, a quadratic one ×16.
 */

/** The best of `repeats` timings of `run`, in milliseconds (the least disturbed by the machine). */
function bestTime(run: () => void, repeats: number): number {
  let best = Number.POSITIVE_INFINITY
  for (let i = 0; i < repeats; i += 1) {
    const started = performance.now()
    run()
    best = Math.min(best, performance.now() - started)
  }
  return best
}

/**
 * Below this, a timing is mostly noise (a garbage collection, a timer's grain): the small size's
 * time is read as at least this much, so a ratio is never made of two near-zero figures.
 */
const NOISE_FLOOR_MS = 5

export type Growth = { small: number; large: number; ratio: number }

/**
 * Times `small` and `large` (the same work at two sizes; `small` once first, to warm the code
 * up), each the best of `repeats`, and answers both times and their ratio.
 */
export function growth(small: () => void, large: () => void, repeats = 3): Growth {
  small()
  const smallTime = bestTime(small, repeats)
  const largeTime = bestTime(large, repeats)
  return {
    small: smallTime,
    large: largeTime,
    ratio: largeTime / Math.max(smallTime, NOISE_FLOOR_MS),
  }
}

/**
 * The ratio a test allows for sizes ×4 apart: twice what linear work takes, half what quadratic
 * work takes.
 */
export const LINEAR_RATIO_FOR_X4 = 8
