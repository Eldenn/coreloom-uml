// Lets a proposal's card handler settle only after the render that shows its outcome: the card
// moves focus when the handler's promise resolves, and a button that goes away after that would
// drop focus on the page.
import * as React from 'react'

import type { Proposal } from '@/lib/architecture-proposals'
import { ShownWaiters } from '@/lib/shown-waiters'

/** How long a gesture waits for its card to render the outcome before it settles anyway. */
const SHOWN_WAIT_MS = 3_000

/**
 * `shown(until)` resolves once this component has rendered (and its children committed) a
 * proposal for which `until` holds, or after `SHOWN_WAIT_MS`. Fed from an effect: by then the
 * card below has the new operations in its props, so its own focus effect, run when the handler's
 * promise resolves, reads the outcome.
 */
export function useWhenRendered(proposal: Proposal) {
  const [waiters] = React.useState(() => new ShownWaiters(proposal, SHOWN_WAIT_MS))
  React.useEffect(() => {
    waiters.shown(proposal)
  }, [waiters, proposal])
  // A card taken off screen (its proposal gone, the page left) never keeps a handler waiting.
  React.useEffect(() => {
    waiters.attach()
    return () => {
      waiters.detach()
    }
  }, [waiters])
  return React.useCallback(
    (until: (proposal: Proposal) => boolean) => waiters.wait(until),
    [waiters],
  )
}
