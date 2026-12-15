// The breadcrumb of a drill-down (coreloom-ui's `Breadcrumb`, in the editor's breadcrumb slot):
// the views it left, each a link back carrying the trail that led to it, then the open view. The
// trail travels in the address (`?trail=`, `view-trail-search.ts`), so a reload keeps it.
import { Link } from '@tanstack/react-router'
import * as React from 'react'

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { useT } from '@/lib/locale'
import { type Crumb, crumbsOf } from '@/model/generated-views'

export function ViewTrail({ trail, current }: { trail: readonly Crumb[]; current: string }) {
  const t = useT().model.generated
  return (
    <Breadcrumb aria-label={t.breadcrumb}>
      <BreadcrumbList>
        {crumbsOf(trail).map(({ crumb, trail: before }) => (
          <React.Fragment key={crumb.diagramId}>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link
                  to="/architectures/$id"
                  params={{ id: crumb.architectureId }}
                  search={{
                    diagram: crumb.diagramId,
                    ...(before.length > 0 ? { trail: before } : {}),
                  }}
                  aria-label={t.backTo(crumb.title)}
                >
                  {crumb.title}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
          </React.Fragment>
        ))}
        <BreadcrumbItem>
          <BreadcrumbPage>{current}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}
