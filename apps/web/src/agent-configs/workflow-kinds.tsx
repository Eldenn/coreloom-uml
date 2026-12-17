// The kinds of node a workflow is drawn with, as the node editor takes them: what starts the work,
// the steps, the checks that loop back when they fail, and the end.
import { CircleCheckIcon, FlagIcon, PlayIcon, ShieldCheckIcon } from 'lucide-react'
import * as React from 'react'

import { WorkflowGateField } from '@/agent-configs/workflow-gate-field'
import { type WhoOptions, WorkflowWhoField } from '@/agent-configs/workflow-who-field'
import { MultiSelect } from '@/components/ui/multi-select'
import type { NodeField, NodeKind } from '@/components/ui/node-editor'
import { useT } from '@/lib/locale'
import {
  gateCheck,
  gateText,
  NO_CHOICE,
  parseWho,
  ROUNDS_DEFAULT,
  ROUNDS_MAX,
} from '@/lib/workflow-graph'

export interface Named {
  slug: string
  name: string
}

const line = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** Without tools (the `agent-tools` flag off, or none attached), the tool fields are not shown. */
export function useWorkflowKinds({
  roles,
  teams,
  tools,
  newTeam,
  readOnly,
}: WhoOptions & { tools: readonly Named[] }): NodeKind[] {
  const t = useT()
  return React.useMemo(() => {
    const { kinds, fields } = t.workflows
    const who = { roles, teams, newTeam, readOnly }
    const options = (items: readonly Named[]) =>
      items.map(({ slug, name }) => ({ value: slug, label: name }))
    const startTool: NodeField = {
      type: 'select',
      name: 'tool',
      label: fields.startTool,
      options: [{ value: NO_CHOICE, label: fields.noTool }, ...options(tools)],
    }
    const stepTools: NodeField = {
      type: 'custom',
      name: 'tools',
      label: fields.tools,
      render: ({ id, value, onChange, describedBy }) => (
        <MultiSelect
          id={id}
          options={options(tools)}
          value={Array.isArray(value) ? (value as string[]) : []}
          onValueChange={onChange}
          placeholder={fields.toolsPlaceholder}
          aria-describedby={describedBy}
        />
      ),
    }
    return [
      {
        type: 'start',
        label: kinds.start,
        description: kinds.startHint,
        icon: PlayIcon,
        inputs: [],
        outputs: [{ id: 'next' }],
        max: 1,
        removable: false,
        defaults: { trigger: '', tool: NO_CHOICE },
        fields: [
          {
            type: 'text',
            name: 'trigger',
            label: fields.trigger,
            placeholder: fields.triggerPlaceholder,
            required: true,
            expression: false,
          },
          ...(tools.length > 0 ? [startTool] : []),
        ],
        summary: ({ trigger }) => line(trigger),
      },
      {
        type: 'step',
        label: kinds.step,
        description: kinds.stepHint,
        icon: CircleCheckIcon,
        outputs: [{ id: 'next' }],
        defaults: { instruction: '', who: NO_CHOICE, tools: [] },
        fields: [
          {
            type: 'textarea',
            name: 'instruction',
            label: fields.instruction,
            description: fields.instructionHint,
            rows: 6,
            required: true,
            expression: false,
          },
          {
            type: 'custom',
            name: 'who',
            label: teams.length > 0 || newTeam ? fields.who : fields.role,
            render: (props) => <WorkflowWhoField {...props} {...who} />,
          },
          ...(tools.length > 0 ? [stepTools] : []),
        ],
        summary: ({ who }) => {
          const { role, team } = parseWho(who)
          return (
            teams.find(({ slug }) => slug === team)?.name ??
            roles.find(({ slug }) => slug === role)?.name
          )
        },
      },
      {
        type: 'gate',
        label: kinds.gate,
        description: kinds.gateHint,
        icon: ShieldCheckIcon,
        outputs: [
          { id: 'pass', label: fields.pass },
          { id: 'fail', label: fields.fail },
        ],
        defaults: { check: gateCheck(undefined), maxRounds: ROUNDS_DEFAULT },
        fields: [
          {
            type: 'custom',
            name: 'check',
            label: fields.check,
            render: (props) => <WorkflowGateField {...props} />,
          },
          {
            type: 'number',
            name: 'maxRounds',
            label: fields.maxRounds,
            description: fields.maxRoundsHint,
            min: 1,
            max: ROUNDS_MAX,
          },
        ],
        summary: ({ check }) => line(gateText(gateCheck(check))),
      },
      {
        type: 'end',
        label: kinds.end,
        description: kinds.endHint,
        icon: FlagIcon,
        outputs: [],
        defaults: { outcome: '' },
        fields: [
          {
            type: 'text',
            name: 'outcome',
            label: fields.outcome,
            placeholder: fields.outcomePlaceholder,
            required: true,
            expression: false,
          },
        ],
        summary: ({ outcome }) => line(outcome),
      },
    ]
  }, [t, roles, teams, tools, newTeam, readOnly])
}
