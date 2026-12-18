// Agent conventions as rows, and the dialogs that create and rename one: used by the page of all
// configurations (in a project or not) and by a configuration's own page.
import { Link, useNavigate } from '@tanstack/react-router'
import { BotIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { AgentConfigSetupContent } from '@/agent-configs/agent-config-setup'
import { DeleteAgentConfigDialog } from '@/agent-configs/agent-config-summary'
import { ItemContextMenu } from '@/assistant/item-context-menu'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { useAppForm } from '@/components/ui/form'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import {
  type AgentConfigSummary,
  NAME_MAX_LENGTH,
  type useAgentConfigs,
  useUpdateAgentConfig,
} from '@/lib/agent-configs'
import { useContextActions } from '@/lib/assistant-context'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'

export function AgentConfigList({
  query,
  searching,
  onCreate,
  selection,
}: {
  query: ReturnType<typeof useAgentConfigs>
  searching: boolean
  onCreate: () => void
  /** Makes the rows selectable: the selected ids, and what ticking a row does. */
  selection?: AgentConfigSelection
}) {
  const t = useT()
  if (query.isPending)
    return (
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
    )
  if (query.isError)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t.agents.loadFailed}</EmptyTitle>
        </EmptyHeader>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t.agents.retry}
        </Button>
      </Empty>
    )
  if (query.data.data.length === 0)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <BotIcon />
          </EmptyMedia>
          <EmptyTitle>{t.agents.emptyTitle}</EmptyTitle>
          {!searching && <EmptyDescription>{t.agents.allEmptyDescription}</EmptyDescription>}
        </EmptyHeader>
        {!searching && (
          <Button onClick={onCreate}>
            <PlusIcon /> {t.agents.new}
          </Button>
        )}
      </Empty>
    )
  return (
    <ItemGroup className="gap-2">
      {query.data.data.map((config) => (
        <AgentConfigRow key={config.id} config={config} selection={selection} />
      ))}
    </ItemGroup>
  )
}

export interface AgentConfigSelection {
  has: (id: number) => boolean
  onToggle: (config: AgentConfigSummary, selected: boolean) => void
}

function AgentConfigRow({
  config,
  selection,
}: {
  config: AgentConfigSummary
  selection?: AgentConfigSelection
}) {
  const t = useT()
  const navigate = useNavigate()
  const [confirming, setConfirming] = React.useState(false)
  const inContext = useContextActions({ kind: 'agent-config', id: config.id, label: config.name })
  const actions = [
    {
      label: t.projects.open,
      icon: <BotIcon />,
      onSelect: () => void navigate({ to: '/agent-configs/$id', params: { id: config.id } }),
    },
    ...inContext,
    {
      label: t.agents.remove,
      icon: <Trash2Icon />,
      destructive: true,
      onSelect: () => {
        setConfirming(true)
      },
    },
  ]
  return (
    <>
      <ItemContextMenu actions={actions}>
        <Item variant="outline" className="relative">
          <ItemMedia variant="icon">
            <BotIcon />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>
              {/* The whole row opens the configuration; the project links stay clickable on top. */}
              <Link
                to="/agent-configs/$id"
                params={{ id: config.id }}
                className="rounded-sm outline-none after:absolute after:inset-0 focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {config.name}
              </Link>
            </ItemTitle>
            <ItemDescription className="relative">
              <ConfigProjects config={config} />
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <RelativeTime
              date={config.updatedAt}
              className="hidden text-[13px] text-muted-foreground sm:inline"
            />
            {selection && (
              // After the link in the row, and positioned, so it stays clickable on top of it.
              <Checkbox
                className="relative"
                aria-label={t.agents.select(config.name)}
                checked={selection.has(config.id)}
                onCheckedChange={(checked) => {
                  selection.onToggle(config, checked === true)
                }}
              />
            )}
          </ItemActions>
        </Item>
      </ItemContextMenu>
      <DeleteAgentConfigDialog config={config} open={confirming} onOpenChange={setConfirming} />
    </>
  )
}

/** Every project that follows a configuration, each a link to its own page. */
export function ConfigProjects({ config }: { config: Pick<AgentConfigSummary, 'projects'> }) {
  const t = useT()
  if (config.projects.length === 0)
    return <span className="text-sm text-muted-foreground">{t.architectures.noProject}</span>
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1">
      {config.projects.map((project) => (
        <Link
          key={project.id}
          to="/projects/$projectId"
          params={{ projectId: project.id }}
          search={{ tab: 'agents' }}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {t.architectures.inProject(project.name)}
        </Link>
      ))}
    </span>
  )
}

/** Creates a configuration, in no project by default, then opens it. */
export function CreateAgentConfigDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const navigate = useNavigate()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.agents.createTitle}</DialogTitle>
          <DialogDescription>{t.agents.intro}</DialogDescription>
        </DialogHeader>
        <AgentConfigSetupContent
          defaultName=""
          onCreated={(id) => {
            onOpenChange(false)
            void navigate({ to: '/agent-configs/$id', params: { id } })
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export function RenameAgentConfigDialog({
  config,
  open,
  onOpenChange,
  onSaved,
}: {
  config: AgentConfigSummary
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const t = useT()
  const update = useUpdateAgentConfig(config.id)
  const form = useAppForm({
    defaultValues: { name: config.name },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1, t.agents.nameRequired).max(NAME_MAX_LENGTH),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await update.mutateAsync({ name: value.name.trim() })
        onOpenChange(false)
        onSaved()
        toast.success(t.agents.renamed)
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.agents.renameTitle}</DialogTitle>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
        >
          <form.AppForm>
            <form.AppField name="name">
              {(field) => <field.TextField label={t.agents.nameLabel} autoComplete="off" />}
            </form.AppField>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false)
                }}
              >
                {t.agents.cancel}
              </Button>
              <form.SubmitButton>{t.agents.save}</form.SubmitButton>
            </DialogFooter>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  )
}
