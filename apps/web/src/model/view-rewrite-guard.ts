// What runs a write of the model that rewrites views (a deletion, a key change). By default it
// just runs; over the architecture editor, the editor's autosave saves the views' pending changes
// first and holds its saves back meanwhile (`afterSaving`), so a draft never meets a 409 on a view
// the write just rewrote, nor writes the old text back over it.
import * as React from 'react'

/** A write that answers the views it rewrote. */
export type ViewRewrite<T> = () => Promise<T>

export type ViewRewriteGuard = <T extends { views: readonly { id: number }[] }>(
  task: ViewRewrite<T>,
) => Promise<T>

const runNow: ViewRewriteGuard = (task) => task()

export const ViewRewriteGuardContext = React.createContext<ViewRewriteGuard>(runNow)

export function useViewRewriteGuard(): ViewRewriteGuard {
  return React.use(ViewRewriteGuardContext)
}
