// A workflow template as a row, the owner's and the ready-made ones alike: when to use it, how many
// steps it has, its agents and the method it is inspired by.
import type * as React from 'react'

import type { TemplateEntry } from '@/agent-configs/workflow-template-entries'
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { useT } from '@/lib/locale'

export function TemplateItem({
  entry,
  children,
}: {
  entry: TemplateEntry
  /** Its actions. */
  children: React.ReactNode
}) {
  const t = useT()
  const steps = entry.graph.nodes.filter((node) => node.kind === 'step').length
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 basis-60 gap-1">
        <ItemTitle>{entry.name}</ItemTitle>
        <ItemDescription className="line-clamp-none">{entry.hint}</ItemDescription>
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.workflows.steps(steps)}
          {entry.roles.length > 0 && (
            <>
              {' · '}
              {t.workflows.templateAgents(entry.roles.map((role) => role.name).join(', '))}
            </>
          )}
          {entry.teams.length > 0 && (
            <>
              {' · '}
              {t.workflows.templateTeams(entry.teams.map((team) => team.name).join(', '))}
            </>
          )}
        </p>
        {entry.source && (
          <p className="m-0 text-[13px] text-muted-foreground">
            {t.workflows.source}{' '}
            <a
              href={entry.source.url}
              target="_blank"
              rel="noreferrer"
              className="text-primary-text underline underline-offset-4"
            >
              {entry.source.name}
            </a>
          </p>
        )}
      </ItemContent>
      <ItemActions>{children}</ItemActions>
    </Item>
  )
}
