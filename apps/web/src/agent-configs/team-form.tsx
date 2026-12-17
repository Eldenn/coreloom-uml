// The fields of one team of agents: its name, what work it takes, its lead, its members and how
// they work. An agent is in one team at most: picking one that is in another moves it, which the
// form says before it is saved. The API checks the whole organisation again.
import * as React from 'react'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { FieldDescription } from '@/components/ui/field'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import type { AgentConfig } from '@/lib/agent-configs'
import { slugify } from '@/lib/agent-role-fields'
import { roleErrorMessage } from '@/lib/agent-roles'
import { type AgentTeam, type TeamFields, useSaveTeam } from '@/lib/agent-teams'
import { useT } from '@/lib/locale'
import {
  agentTeam,
  placeProblem,
  TEAM_MEMBERS_MAX,
  TEAM_NAME_MAX_LENGTH,
  TEAM_PURPOSE_MAX_LENGTH,
  teamsLeft,
} from '@/lib/team-chart'

function useTeamSchema() {
  const t = useT().teams
  const line = (max: number) => z.string().trim().min(1, t.required).max(max, t.tooLong(max))
  return z.object({
    name: line(TEAM_NAME_MAX_LENGTH).refine(
      // Blank, it is told once: required.
      (name) => name.trim() === '' || slugify(name) !== '',
      t.nameInvalid,
    ),
    purpose: line(TEAM_PURPOSE_MAX_LENGTH),
    lead: z.string().min(1, t.chooseLead),
    members: z.array(z.string()).min(1, t.chooseMember).max(TEAM_MEMBERS_MAX),
    mode: z.enum(['parallel', 'together']),
  })
}

/** The agents as options; those who cannot join are disabled, and `refused` says who and why. */
function useAgentOptions(config: AgentConfig, team?: AgentTeam) {
  const t = useT().teams
  const others = config.teams.filter((other) => other.id !== team?.id)
  const agents = config.roles.map(({ slug, name }) => {
    const current = agentTeam(others, slug)
    return {
      name,
      problem: placeProblem(config, slug, team?.slug),
      option: { value: slug, label: current ? t.inTeam(name, current.name) : name },
    }
  })
  const named = (wanted: 'head' | 'lead') =>
    agents.filter(({ problem }) => problem === wanted).map(({ name }) => name)
  const refused = [
    named('head').map((name) => t.isHead(name)),
    named('lead').length > 0 ? [t.areLeads(named('lead').join(', '))] : [],
  ]
    .flat()
    .join(' ')
  const options = agents.map(({ option, problem }) => ({ ...option, disabled: problem !== null }))
  return { options, refused }
}

/** What saving changes elsewhere, and what this choice of agents costs. */
function TeamNotes({
  config,
  team,
  values,
}: {
  config: AgentConfig
  team?: AgentTeam
  values: TeamFields
}) {
  const t = useT().teams
  const left = teamsLeft(config.teams, [values.lead, ...values.members], team?.slug)
  const lead = config.roles.find((role) => role.slug === values.lead)
  return (
    <div className="flex flex-col gap-1.5" aria-live="polite">
      {left.map(({ name, incomplete }) => (
        <p key={name} className="m-0 text-[13px] text-warning">
          {incomplete ? t.leavesIncomplete(name) : t.leaves(name)}
        </p>
      ))}
      {values.mode === 'together' && lead && !lead.rights.includes('write') && (
        <p className="m-0 text-[13px] text-warning">{t.documentOnly(lead.name)}</p>
      )}
      <FieldDescription>{t.cost}</FieldDescription>
    </div>
  )
}

/** Closed while it saves, the form has nothing left to say to a screen that has moved on. */
function useShown() {
  const shown = React.useRef(false)
  React.useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])
  return shown
}

export function TeamForm({
  configId,
  config,
  team,
  onDone,
}: {
  configId: number
  config: AgentConfig
  /** Left out for a new team. */
  team?: AgentTeam
  /** With the team saved; without one when it is given up. */
  onDone: (team?: AgentTeam) => void
}) {
  const t = useT().teams
  const schema = useTeamSchema()
  const save = useSaveTeam(configId)
  const shown = useShown()
  const { options, refused } = useAgentOptions(config, team)
  const defaultValues: TeamFields = {
    name: team?.name ?? '',
    purpose: team?.purpose ?? '',
    lead: team?.lead ?? '',
    members: team?.members ?? [],
    mode: team?.mode ?? 'parallel',
  }
  const form = useAppForm({
    defaultValues,
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      const fields = { ...value, name: value.name.trim(), purpose: value.purpose.trim() }
      try {
        const saved = await save.mutateAsync({ teamId: team?.id, ...fields })
        toast.success(t.saved)
        if (shown.current) onDone(saved.team)
      } catch (error) {
        toast.error(roleErrorMessage(error, t.failed))
      }
    },
  })

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        // A dialog opened from another form: this one is not that form's.
        e.stopPropagation()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label={t.name}
              description={t.nameHint}
              maxLength={TEAM_NAME_MAX_LENGTH}
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="purpose">
          {(field) => (
            <field.TextField
              label={t.purpose}
              description={t.purposeHint}
              maxLength={TEAM_PURPOSE_MAX_LENGTH}
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField
          name="lead"
          listeners={{
            onChange: ({ value }) => {
              const members = form.getFieldValue('members')
              if (members.includes(value))
                form.setFieldValue(
                  'members',
                  members.filter((member) => member !== value),
                )
            },
          }}
        >
          {(field) => (
            <field.SelectField
              label={t.lead}
              description={[team?.lead === null && t.chooseLead, t.leadHint, refused]
                .filter(Boolean)
                .join(' ')}
              placeholder={t.leadPlaceholder}
              options={options}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.lead}>
          {(lead) => (
            <form.AppField name="members">
              {(field) => (
                <field.MultiSelectField
                  label={t.members}
                  description={[
                    team?.members.length === 0 && t.chooseMember,
                    t.membersHint(TEAM_MEMBERS_MAX),
                    refused,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  placeholder={t.membersPlaceholder}
                  maxSelected={TEAM_MEMBERS_MAX}
                  options={options.filter((option) => option.value !== lead)}
                />
              )}
            </form.AppField>
          )}
        </form.Subscribe>
        <form.AppField name="mode">
          {(field) => (
            <field.RadioCardField
              label={t.mode}
              orientation="horizontal"
              options={(['parallel', 'together'] as const).map((mode) => ({
                value: mode,
                title: t.modes[mode],
                description: t.modeHints[mode],
              }))}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values}>
          {(values) => <TeamNotes config={config} team={team} values={values} />}
        </form.Subscribe>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onDone()
            }}
          >
            {t.cancel}
          </Button>
          <form.SubmitButton>{t.save}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}
