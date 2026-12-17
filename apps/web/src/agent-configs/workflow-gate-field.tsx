// What a check of a workflow looks at: a command that must succeed, a file that must exist or a
// person's answer. One kind at a time, each with its one text.
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { NodeFieldRenderProps } from '@/components/ui/node-editor'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useT } from '@/lib/locale'
import { type GateCheck, gateCheck, gateText } from '@/lib/workflow-graph'

const KINDS = ['command', 'file', 'approval'] as const satisfies readonly GateCheck['kind'][]
const TEXT_KEY = { command: 'command', file: 'path', approval: 'question' } as const

export function WorkflowGateField({
  id,
  labelId,
  value,
  onChange,
}: Pick<NodeFieldRenderProps, 'id' | 'labelId' | 'value' | 'onChange'>) {
  const { fields } = useT().workflows
  const check = gateCheck(value)
  const { kind } = check
  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl
        size="sm"
        fullWidth
        aria-labelledby={labelId}
        options={KINDS.map((item) => ({ value: item, label: fields.checkKinds[item] }))}
        value={kind}
        onValueChange={(next) => {
          onChange(gateCheck({ kind: next }))
        }}
      />
      <Field>
        <FieldLabel htmlFor={id}>{fields.checkLabels[kind]}</FieldLabel>
        <Input
          id={id}
          value={gateText(check)}
          placeholder={fields.checkPlaceholders[kind]}
          autoComplete="off"
          spellCheck={kind === 'approval'}
          onChange={(e) => {
            onChange({ kind, [TEXT_KEY[kind]]: e.target.value })
          }}
        />
      </Field>
    </div>
  )
}
