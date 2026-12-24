// The Design tab's four views, each with how much it holds. Links, not tabs: a view has its own
// address, opens in a new window, and the browser's Back returns to it.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import { DESIGN_VIEWS, type DesignView } from '@/lib/design-views'
import { useLocale, useT } from '@/lib/locale'
import { cn } from '@/lib/utils'

export function DesignNav({
  projectId,
  view,
  counts,
  flags,
}: {
  projectId: number
  view: DesignView
  /** How much each view holds, once known. */
  counts: Partial<Record<DesignView, number>>
  flags: { rules: boolean }
}) {
  const t = useT().design
  const { locale } = useLocale()
  const navRef = React.useRef<HTMLElement>(null)
  const widths = Object.values(counts).join()
  // On a phone the views scroll sideways: the one shown is brought into sight, again once the
  // counts have widened the links.
  React.useEffect(() => {
    const nav = navRef.current
    const current = nav?.querySelector<HTMLElement>('[aria-current]')
    if (nav && current) nav.scrollLeft = current.offsetLeft - nav.offsetLeft - nav.clientWidth / 2
  }, [view, widths])
  const number = new Intl.NumberFormat(locale)
  return (
    <nav
      ref={navRef}
      aria-label={t.views}
      className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-md border border-border-subtle bg-surface p-1"
    >
      {DESIGN_VIEWS.filter((item) => item !== 'rules' || flags.rules).map((item) => {
        const count = counts[item]
        return (
          <Link
            key={item}
            to="/projects/$projectId"
            params={{ projectId }}
            // Only the view: the filters of the one left do not follow.
            search={{ tab: 'design', list: item }}
            resetScroll={false}
            aria-current={item === view ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-sm px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors duration-fast outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring md:px-3',
              item === view && 'bg-accent text-foreground',
            )}
          >
            {t.viewNames[item]}
            {count !== undefined && (
              <span className="font-normal text-muted-foreground tabular-nums">
                {number.format(count)}
              </span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}
