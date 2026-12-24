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
    /** After a row left by its own buttons: the list, read again, is drawn a moment later. */
    onRowGone: (index: number) => {
      setTimeout(() => {
        focusPlace(index)
      })
    },
    /**
     * After a record left by an action of its sheet; `index`, its place before. Closed since, the
     * sheet had given the focus back to the row, and it went with it. Focus that is anywhere else
     * stays there: a sheet closing, the next one open, a field.
     */
    onRecordGone: (index: number) => {
      setTimeout(() => {
        if (document.activeElement === document.body) focusPlace(index)
      })
    },
  }
}
