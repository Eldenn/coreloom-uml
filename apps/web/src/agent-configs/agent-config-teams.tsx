// The teams of a configuration's agents (behind the `agent-teams` flag, on top of `agent-roles`):
// who the main session starts, as a chart to read, then the teams to change one by one and the role
// the main session takes. A complete team is written in AGENTS.md at the next generation.
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'

import { TeamForm } from '@/agent-configs/team-form'
import { AgentGraph } from '@/components/ui/agent-graph'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { Popconfirm } from '@/components/ui/popconfirm'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/sonner'
import { useIsMobile } from '@/hooks/use-mobile'
import type { AgentConfig } from '@/lib/agent-configs'
import { roleErrorMessage } from '@/lib/agent-roles'
import { type AgentTeam, useDeleteTeam, useSetHead } from '@/lib/agent-teams'
import { useT } from '@/lib/locale'
import { agentTeam, teamBlocker, teamChart, TEAMS_MAX } from '@/lib/team-chart'
import { NO_CHOICE } from '@/lib/workflow-graph'

/** The coding tools the catalog writes agent files for: teams reach no other. */
const ROLE_TARGETS: readonly AgentConfig['targets'][number][] = ['claude-code', 'codex', 'generic']

export function AgentConfigTeams({
  configId,
  config,
  onShowAgents,
}: {
  configId: number
  config: AgentConfig
  /** Opens the section where agents are added. */
  onShowAgents: () => void
}) {
  const t = useT().teams
  /** The team in the form, or a new one. */
  const [draft, setDraft] = React.useState<AgentTeam | 'new' | null>(null)
  const addRef = React.useRef<HTMLButtonElement>(null)
  const blocker = teamBlocker(config)
  const close = () => {
    setDraft(null)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle id="agent-teams-title">{t.title}</CardTitle>
        <CardDescription className="max-sm:col-span-2">{t.hint}</CardDescription>
        <CardAction className="max-sm:col-span-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start">
          <Button
            ref={addRef}
            variant="outline"
            size="sm"
            disabled={blocker !== null}
            onClick={() => {
              setDraft('new')
            }}
          >
            <PlusIcon /> {t.create}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!config.targets.some((target) => ROLE_TARGETS.includes(target)) && (
          <p className="m-0 text-[13px] text-warning">{t.noTarget}</p>
        )}
        {blocker === 'full' && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.full(TEAMS_MAX)}</p>
        )}
        {config.teams.length === 0 ? (
          <Empty className="border py-6">
            <EmptyHeader>
              <EmptyTitle className="text-[14px] font-normal text-muted-foreground">
                {blocker === 'agents' ? t.needsAgents : t.empty}
              </EmptyTitle>
            </EmptyHeader>
            {blocker === 'agents' && (
              <EmptyContent>
                <Button variant="outline" size="sm" onClick={onShowAgents}>
                  {t.showAgents}
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <>
            <TeamChart config={config} />
            <ItemGroup aria-labelledby="agent-teams-title" className="gap-2">
              {config.teams.map((team) => (
                <TeamItem
                  key={team.id}
                  configId={configId}
                  config={config}
                  team={team}
                  onEdit={() => {
                    setDraft(team)
                  }}
                  onDeleted={() => addRef.current?.focus()}
                />
              ))}
            </ItemGroup>
            {blocker === 'agents' && (
              <p className="m-0 text-[13px] text-muted-foreground">{t.needsAgents}</p>
            )}
          </>
        )}
        {config.roles.length > 0 && <HeadField configId={configId} config={config} />}
      </CardContent>
      <Dialog open={draft !== null} onOpenChange={close}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{draft === 'new' ? t.createTitle : t.editTitle}</DialogTitle>
            <DialogDescription>{t.formHint}</DialogDescription>
          </DialogHeader>
          {draft !== null && (
            <TeamForm
              configId={configId}
              config={config}
              team={draft === 'new' ? undefined : draft}
              onDone={close}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  )
}

function TeamChart({ config }: { config: AgentConfig }) {
  const t = useT().teams
  const mobile = useIsMobile()
  const [view, setView] = React.useState<'graph' | 'list'>()
  const { roles, teams, head } = config
  const chart = React.useMemo(
    () => teamChart({ roles, teams, head }, t.mainSession),
    [roles, teams, head, t],
  )
  return (
    <AgentGraph
      {...chart}
      label={t.chart}
      legend={false}
      view={view ?? (mobile ? 'list' : 'graph')}
      onViewChange={setView}
    />
  )
}

function TeamItem({
  configId,
  config,
  team,
  onEdit,
  onDeleted,
}: {
  configId: number
  config: AgentConfig
  team: AgentTeam
  onEdit: () => void
  onDeleted: () => void
}) {
  const t = useT().teams
  const remove = useDeleteTeam(configId)
  const nameOf = (slug: string) => config.roles.find((role) => role.slug === slug)?.name ?? slug
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 basis-60 gap-1">
        <ItemTitle className="flex flex-wrap items-center gap-2">
          {team.name}
          <Badge variant="outline">{t.modes[team.mode]}</Badge>
          {!team.complete && <Badge variant="warning">{t.incomplete}</Badge>}
        </ItemTitle>
        <ItemDescription className="line-clamp-2">{team.purpose}</ItemDescription>
        <p className="m-0 text-[13px] text-muted-foreground">
          {team.lead === null ? t.noLead : t.leadValue(nameOf(team.lead))}
          {' · '}
          {team.members.length === 0
            ? t.noMember
            : t.membersValue(team.members.map(nameOf).join(', '))}
        </p>
      </ItemContent>
      <ItemActions>
        <Button variant="ghost" size="sm" aria-label={t.editOne(team.name)} onClick={onEdit}>
          <PencilIcon /> {t.edit}
        </Button>
        <Popconfirm
          title={t.removeTitle(team.name)}
          description={t.removeText}
          confirmLabel={t.remove}
          cancelLabel={t.cancel}
          destructive
          align="end"
          onConfirm={async () => {
            try {
              await remove.mutateAsync(team.id)
              toast.success(t.removed)
              onDeleted()
            } catch (error) {
              toast.error(roleErrorMessage(error, t.failed))
            }
          }}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t.removeOne(team.name)}
          >
            <Trash2Icon />
          </Button>
        </Popconfirm>
      </ItemActions>
    </Item>
  )
}

/** The role the main session takes, among the agents of no team; saved at once. */
function HeadField({ configId, config }: { configId: number; config: AgentConfig }) {
  const t = useT().teams
  const id = React.useId()
  const setHead = useSetHead(configId)
  const free = config.roles.filter((role) => !agentTeam(config.teams, role.slug))
  return (
    <Field>
      <FieldLabel htmlFor={id}>{t.head}</FieldLabel>
      <Select
        value={config.head ?? NO_CHOICE}
        disabled={setHead.isPending}
        onValueChange={(value) => {
          setHead.mutate(value === NO_CHOICE ? null : value, {
            onSuccess: () => toast.success(t.headSaved),
            onError: (error) => toast.error(roleErrorMessage(error, t.failed)),
          })
        }}
      >
        <SelectTrigger id={id} aria-describedby={`${id}-hint`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_CHOICE}>{t.noHead}</SelectItem>
          {free.map((role) => (
            <SelectItem key={role.slug} value={role.slug}>
              {role.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription id={`${id}-hint`}>{t.headHint}</FieldDescription>
    </Field>
  )
}
