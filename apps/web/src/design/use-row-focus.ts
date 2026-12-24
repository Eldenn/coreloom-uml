import * as React from 'react'

import type { WindowListHandle } from '@/design/window-list'

/**
 * Where focus goes when a row's sheet closes or the row leaves the list: the row, or the one now
 * at its place, or the view's title once there is none.
 */
export function useRowFocus() {
  const listRef = React.useRef<WindowListHandle>(null)
  const titleRef = React.useRef<HTMLHeadingElement>(null)
  const removedAt = React.useRef(-1)
  const focusPlace = (index: number) => {
    if (index === -1 || !listRef.current?.focusRow(index)) titleRef.current?.focus()
  }
  return {
    listRef,
    titleRef,
    /** Before a row is removed from its sheet: the place `onSheetClosed` goes back to. */
    markRemoved: (index: number) => {
      removedAt.current = index
    },
    /** `index`: where the sheet's record is in the list, -1 when it is not there. */
    onSheetClosed: (index: number) => {
      focusPlace(index === -1 ? removedAt.current : index)
      removedAt.current = -1
    },
    /** After the control that had the focus went on purpose, a selection's bar cleared by hand. */
    moveTo: (index: number) => {
      setTimeout(() => {
        focusPlace(index)
      })
    },
    /**
     * After a request that took a row out of the list; `index`, its place before. The list, read
     * again, is drawn a moment later, and the focus went with the row if it was still there. Focus
     * that is anywhere else stays: a sheet closing, the next one open, a field being typed in.
     */
    onRowGone: (index: number) => {
      setTimeout(() => {
        if (document.activeElement === document.body) focusPlace(index)
      })
    },
  }
}
