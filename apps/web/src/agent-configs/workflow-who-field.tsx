// Who does a step of a workflow: an agent, a team or nobody in particular. A team can be made from
// here, in a dialog, without leaving the drawing; the step then takes it.
import { PlusIcon } from 'lucide-react'
import * as React from 'react'

import { TeamForm } from '@/agent-configs/team-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { FieldDescription } from '@/components/ui/field'
import type { NodeFieldRenderProps } from '@/components/ui/node-editor'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { AgentConfig } from '@/lib/agent-configs'
import { useT } from '@/lib/locale'
import { teamBlocker, TEAMS_MAX } from '@/lib/team-chart'
import { NO_CHOICE, parseWho, roleChoice, teamChoice, whoChoice } from '@/lib/workflow-graph'

export interface WhoOptions {
  roles: readonly { slug: string; name: string }[]
  /** Those of a template are complete. */
  teams: readonly { slug: string; name: string; complete?: boolean }[]
  /** The configuration a team can be made in from here; none for a template. */
  newTeam?: { configId: number; config: AgentConfig }
  readOnly?: boolean
}

export function WorkflowWhoField({
  id,
  value,
  onChange,
  describedBy,
  roles,
  teams,
  newTeam,
  readOnly = false,
}: Pick<NodeFieldRenderProps, 'id' | 'value' | 'onChange' | 'describedBy'> & WhoOptions) {
  const t = useT()
  const { fields } = t.workflows
  const { role, team } = parseWho(value)
  return (
    <div className="flex flex-col gap-2">
      <Select value={whoChoice({ role, team })} onValueChange={onChange} disabled={readOnly}>
        <SelectTrigger
          id={id}
          aria-describedby={[describedBy, team && `${id}-cost`].filter(Boolean).join(' ')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_CHOICE}>{fields.noRole}</SelectItem>
          <WhoGroup label={fields.whoAgents} items={roles} current={role} toValue={roleChoice} />
          <WhoGroup
            label={fields.whoTeams}
            items={teams.map(({ slug, name, complete }) => ({
              slug,
              name: complete === false ? fields.incompleteTeam(name) : name,
            }))}
            current={team}
            toValue={teamChoice}
          />
        </SelectContent>
      </Select>
      {team && <FieldDescription id={`${id}-cost`}>{t.teams.cost}</FieldDescription>}
      {newTeam && !readOnly && (
        <NewTeam
          {...newTeam}
          onCreated={(slug) => {
            onChange(teamChoice(slug))
          }}
        />
      )}
    </div>
  )
}

/** The agents, or the teams; one that no longer exists stays, so that opening a step keeps it. */
function WhoGroup({
  label,
  items,
  current,
  toValue,
}: {
  label: string
  items: readonly { slug: string; name: string }[]
  current: string | null
  toValue: (slug: string) => string
}) {
  const gone = current !== null && !items.some(({ slug }) => slug === current)
  const shown = gone ? [...items, { slug: current, name: current }] : items
  if (shown.length === 0) return null
  return (
    <SelectGroup>
      <SelectLabel>{label}</SelectLabel>
      {shown.map(({ slug, name }) => (
        <SelectItem key={slug} value={toValue(slug)}>
          {name}
        </SelectItem>
      ))}
    </SelectGroup>
  )
}

function NewTeam({
  configId,
  config,
  onCreated,
}: NonNullable<WhoOptions['newTeam']> & { onCreated: (slug: string) => void }) {
  const t = useT()
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const blocker = teamBlocker(config)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={blocker !== null}
          aria-describedby={blocker ? id : undefined}
        >
          <PlusIcon /> {t.workflows.fields.newTeam}
        </Button>
      </DialogTrigger>
      {blocker && (
        <FieldDescription id={id}>
          {blocker === 'full' ? t.teams.full(TEAMS_MAX) : t.workflows.fields.newTeamNeedsAgents}
        </FieldDescription>
      )}
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"
        // The canvas listens on the whole document: Delete here would remove the step behind.
        onKeyDown={(e) => {
          e.stopPropagation()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.teams.createTitle}</DialogTitle>
          <DialogDescription>{t.teams.formHint}</DialogDescription>
        </DialogHeader>
        <TeamForm
          configId={configId}
          config={config}
          onDone={(team) => {
            setOpen(false)
            if (team) onCreated(team.slug)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
