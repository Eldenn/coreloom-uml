// A long list on the page's own scroll: only the rows near the screen are in the DOM, and the page
// stays the only thing that scrolls. Rows may differ in height and in kind (a group's heading, a
// record): each is measured once drawn. The row last focused stays drawn with its neighbours, so
// scrolling away never drops the focus and Tab goes on from it.
import { defaultRangeExtractor, type Range, useWindowVirtualizer } from '@tanstack/react-virtual'
import * as React from 'react'

/** Rows drawn beyond each edge of the screen. */
const OVERSCAN = 10
/** How long End follows the page's end: the last rows are drawn and measured in a few frames. */
const END_FRAMES = 10

export interface WindowListHandle {
  /**
   * Focuses the main control of the row at `index`, drawn and scrolled to if need be, or of the
   * last row when the list is now shorter; false when there is no row at all.
   */
  focusRow: (index: number) => boolean
}

export function WindowList<T>({
  items,
  getKey,
  renderItem,
  estimateSize,
  'aria-label': ariaLabel,
  ref,
}: {
  items: readonly T[]
  /** Stable and unique, so that heights and focus follow a row when the list changes. */
  getKey: (item: T) => string | number
  renderItem: (item: T, index: number) => React.ReactNode
  /** A row's height in px before it is measured. */
  estimateSize: (item: T) => number
  'aria-label': string
  ref?: React.Ref<WindowListHandle>
}) {
  // The virtualizer answers new rows from the same functions: a memoized render would freeze.
  'use no memo'
  const listRef = React.useRef<HTMLUListElement>(null)
  const [scrollMargin, setScrollMargin] = React.useState(0)
  const [heldKey, setHeldKey] = React.useState<string | number | null>(null)
  const held = heldKey === null ? -1 : items.findIndex((item) => getKey(item) === heldKey)

  // Where the list starts in the page: read again when anything above it changes the page's height.
  React.useLayoutEffect(() => {
    const measure = () => {
      const top = listRef.current?.getBoundingClientRect().top
      if (top !== undefined) setScrollMargin(Math.round(top + window.scrollY))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    return () => {
      observer.disconnect()
    }
  }, [])

  const virtualizer = useWindowVirtualizer({
    count: items.length,
    estimateSize: (index) => estimateSize(items[index]),
    getItemKey: (index) => getKey(items[index]),
    overscan: OVERSCAN,
    scrollMargin,
    rangeExtractor: (range: Range) => {
      const drawn = new Set(defaultRangeExtractor(range))
      if (held !== -1)
        for (const index of [held - 1, held, held + 1])
          if (index >= 0 && index < range.count) drawn.add(index)
      return [...drawn].sort((a, b) => a - b)
    },
  })

  // The page's end moves as rows never drawn are measured on the way: End would stop short of it.
  React.useEffect(() => {
    let frame = 0
    /** To the page's end, and again while it moves; `from`: where the last step left the page. */
    const follow = (steps: number, from: number) => {
      // Something else scrolled the page back meanwhile, a filter say.
      if (steps === 0 || window.scrollY < from) return
      window.scrollTo({ top: document.documentElement.scrollHeight })
      const top = window.scrollY
      frame = requestAnimationFrame(() => {
        follow(steps - 1, top)
      })
    }
    const toEnd = (event: KeyboardEvent) => {
      if (event.key !== 'End' || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey)
        return
      // A field, a menu or a sheet has its own End.
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [role="dialog"], [role="listbox"]'))
      )
        return
      event.preventDefault()
      cancelAnimationFrame(frame)
      follow(END_FRAMES, 0)
    }
    window.addEventListener('keydown', toEnd)
    return () => {
      window.removeEventListener('keydown', toEnd)
      cancelAnimationFrame(frame)
    }
  }, [])

  /**
   * Focuses what opens or unfolds the row, else its first control, which scrolls to it; false when
   * the row is not drawn.
   */
  const focusControl = (index: number) => {
    const row = listRef.current?.querySelector(`[data-index="${String(index)}"]`)
    const control =
      row?.querySelector<HTMLElement>('[aria-haspopup], [aria-expanded]') ??
      row?.querySelector<HTMLElement>('button, a, input')
    control?.focus()
    return control != null
  }
  const wanted = React.useRef<number | null>(null)
  React.useImperativeHandle(ref, () => ({
    focusRow: (index) => {
      const place = Math.max(0, Math.min(index, items.length - 1))
      if (items.length === 0) return false
      if (!focusControl(place)) {
        // Out of the screen: held, it is drawn wherever it is, then focused by the effect below.
        wanted.current = place
        setHeldKey(getKey(items[place]))
      }
      return true
    },
  }))
  React.useLayoutEffect(() => {
    if (wanted.current === null) return
    focusControl(wanted.current)
    wanted.current = null
  })

  return (
    <ul
      ref={listRef}
      aria-label={ariaLabel}
      className="relative m-0 list-none p-0"
      // Heights and places are known at run time only.
      style={{ height: virtualizer.getTotalSize() }}
      onFocus={(event) => {
        const index = event.target.closest<HTMLElement>('[data-index]')?.dataset.index
        if (index !== undefined) setHeldKey(getKey(items[Number(index)]))
      }}
    >
      {virtualizer.getVirtualItems().map((row) => (
        <li
          key={row.key}
          data-index={row.index}
          ref={virtualizer.measureElement}
          aria-setsize={items.length}
          aria-posinset={row.index + 1}
          // A control focused from the keyboard stops clear of the header, the sticky filters and a selection bar.
          className="absolute inset-x-0 top-0 [&_:is(button,a,input)]:scroll-mt-52 [&_:is(button,a,input)]:scroll-mb-52 md:[&_:is(button,a,input)]:scroll-mt-36 md:[&_:is(button,a,input)]:scroll-mb-28"
          style={{ transform: `translateY(${String(row.start - scrollMargin)}px)` }}
        >
          {renderItem(items[row.index], row.index)}
        </li>
      ))}
    </ul>
  )
}
