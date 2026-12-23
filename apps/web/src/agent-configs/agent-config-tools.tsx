// Tools of a configuration (behind the `agent-tools` flag): MCP servers, HTTP APIs and command
// line tools the coding agents get, attached from the approved catalog, built in, or typed by the
// owner. The next generation declares the servers in every coding tool's settings and names the
// others in the instructions. The values of their variables are typed here once, stored encrypted
// and never shown again: only their last characters come back, and only the CLI reads them, when
// it starts the server.
import { BookCopyIcon, KeyRoundIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { ToolForm } from '@/agent-configs/agent-config-tool-form'
import { ToolPicker } from '@/agent-configs/agent-config-tool-picker'
import { GithubCliStatus } from '@/agent-configs/github-cli-status'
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useAppForm } from '@/components/ui/form'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { Popconfirm } from '@/components/ui/popconfirm'
import { RelativeTime } from '@/components/ui/relative-time'
import { toast } from '@/components/ui/sonner'
import type { AgentConfig } from '@/lib/agent-configs'
import {
  type AgentToolItem,
  isGithubCli,
  missingValues,
  TOOL_VALUE_MAX_LENGTH,
  type ToolEnv,
  toolLocation,
  TOOLS_MAX,
} from '@/lib/agent-tool-fields'
import {
  toolErrorMessage,
  useDeleteTool,
  useDeleteToolValue,
  useSaveToolValue,
} from '@/lib/agent-tools'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'

/** What the tool dialog edits: a stored tool, or a new custom one. */
type ToolDraft = { tool: AgentToolItem } | 'new'

/** The variable whose value is being typed. */
interface ValueDraft {
  tool: AgentToolItem
  variable: ToolEnv
}

export function AgentConfigTools({ configId, config }: { configId: number; config: AgentConfig }) {
  const t = useT()
  const [draft, setDraft] = React.useState<ToolDraft | null>(null)
  const [picking, setPicking] = React.useState(false)
  const [value, setValue] = React.useState<ValueDraft | null>(null)
  const addRef = React.useRef<HTMLButtonElement>(null)
  const full = config.tools.length >= TOOLS_MAX

  return (
    <Card>
      <CardHeader>
        <CardTitle id="agent-tools-title">{t.tools.title}</CardTitle>
        <CardDescription>{t.tools.hint}</CardDescription>
        <CardAction className="flex flex-wrap justify-end gap-2 max-sm:col-span-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-start">
          <Button
            ref={addRef}
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => {
              setPicking(true)
            }}
          >
            <BookCopyIcon /> {t.tools.addFromCatalog}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={full}
            onClick={() => {
              setDraft('new')
            }}
          >
            <PlusIcon /> {t.tools.addCustom}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {full && <p className="m-0 text-[13px] text-muted-foreground">{t.tools.full(TOOLS_MAX)}</p>}
        {config.tools.length === 0 ? (
          <Empty className="border py-6">
            <EmptyHeader>
              <EmptyTitle className="text-[14px] font-normal text-muted-foreground">
                {t.tools.empty}
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup aria-labelledby="agent-tools-title" className="gap-2">
            {config.tools.map((tool) => (
              <ToolItem
                key={tool.id}
                configId={configId}
                tool={tool}
                onEdit={() => {
                  setDraft({ tool })
                }}
                onSetValue={(variable) => {
                  setValue({ tool, variable })
                }}
                onDeleted={() => addRef.current?.focus()}
              />
            ))}
          </ItemGroup>
        )}
        <p className="m-0 text-[12.5px] text-muted-foreground">{t.tools.valuesHint}</p>
      </CardContent>
      <ToolPicker
        configId={configId}
        tools={config.tools}
        open={picking}
        onOpenChange={setPicking}
      />
      <ToolDialog
        configId={configId}
        draft={draft}
        onClose={() => {
          setDraft(null)
        }}
      />
      <ValueDialog
        configId={configId}
        draft={value}
        onClose={() => {
          setValue(null)
        }}
      />
    </Card>
  )
}

function SourceBadge({ tool }: { tool: AgentToolItem }) {
  const t = useT().tools
  if (tool.source === 'registry')
    return (
      <Badge variant="secondary">
        {tool.registry ? t.sourceRegistryVersion(tool.registry.version) : t.sources.registry}
      </Badge>
    )
  if (tool.source === 'builtin') return <Badge variant="default">{t.sources.builtin}</Badge>
  return <Badge variant="warning">{t.sources.custom}</Badge>
}

function ToolItem({
  configId,
  tool,
  onEdit,
  onSetValue,
  onDeleted,
}: {
  configId: number
  tool: AgentToolItem
  onEdit: () => void
  onSetValue: (variable: ToolEnv) => void
  onDeleted: () => void
}) {
  const t = useT()
  const remove = useDeleteTool(configId)
  const location = toolLocation(tool)
  const missing = missingValues(tool)
  const agentGithub = useFeature('agent-github')
  return (
    <Item variant="outline" size="sm" className="items-start">
      <ItemContent className="min-w-0 gap-1.5 max-sm:basis-full">
        <ItemTitle className="flex flex-wrap items-center gap-2">
          {tool.name}
          <code className="font-mono text-[12px] font-normal text-muted-foreground">
            {tool.slug}
          </code>
          <Badge variant="outline">{t.tools.kinds[tool.kind]}</Badge>
          <SourceBadge tool={tool} />
          {missing.length > 0 && (
            <Badge variant="warning">{t.tools.missingCount(missing.length)}</Badge>
          )}
        </ItemTitle>
        {tool.instructions && (
          <ItemDescription className="line-clamp-2">{tool.instructions}</ItemDescription>
        )}
        {tool.kind !== 'cli' && (
          <p className="m-0 min-w-0 font-mono text-[12px] break-all text-muted-foreground">
            {location ?? t.tools.builtinLocation}
          </p>
        )}
        {agentGithub && isGithubCli(tool) && <GithubCliStatus />}
        {tool.env.length > 0 && (
          <ul
            className="m-0 flex list-none flex-col gap-1.5 p-0"
            aria-label={t.tools.variablesOf(tool.name)}
          >
            {tool.env.map((variable) => (
              <VariableRow
                key={variable.name}
                configId={configId}
                tool={tool}
                variable={variable}
                onSetValue={() => {
                  onSetValue(variable)
                }}
              />
            ))}
          </ul>
        )}
      </ItemContent>
      <ItemActions>
        <Button variant="ghost" size="sm" aria-label={t.tools.editTool(tool.name)} onClick={onEdit}>
          <PencilIcon /> {t.tools.edit}
        </Button>
        <Popconfirm
          title={t.tools.deleteTitle(tool.name)}
          description={t.tools.deleteText}
          confirmLabel={t.tools.delete}
          cancelLabel={t.tools.cancel}
          destructive
          align="end"
          onConfirm={async () => {
            try {
              await remove.mutateAsync(tool.id)
              toast.success(t.tools.deleted)
              onDeleted()
            } catch (error) {
              toast.error(toolErrorMessage(error, t.tools.failed))
            }
          }}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t.tools.deleteTool(tool.name)}
          >
            <Trash2Icon />
          </Button>
        </Popconfirm>
      </ItemActions>
    </Item>
  )
}

/** One variable: its name, whether a value is saved (its last characters), and what to do. */
function VariableRow({
  configId,
  tool,
  variable,
  onSetValue,
}: {
  configId: number
  tool: AgentToolItem
  variable: ToolEnv
  onSetValue: () => void
}) {
  const t = useT().tools
  const clear = useDeleteToolValue(configId)
  const saved = tool.values.find((value) => value.name === variable.name)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border-subtle bg-inset px-3 py-2">
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <code className="font-mono text-[12.5px] text-foreground">{variable.name}</code>
          {!variable.required && <Badge variant="outline">{t.optional}</Badge>}
        </span>
        {variable.description && (
          <span className="text-[12.5px] text-muted-foreground">{variable.description}</span>
        )}
      </div>
      <span className="text-[12.5px] text-muted-foreground">
        {saved ? (
          <>
            <code className="font-mono text-fg-secondary" aria-label={t.savedEnding(saved.hint)}>
              <span aria-hidden>
                {'•'.repeat(8)}
                {saved.hint}
              </span>
            </code>{' '}
            · <RelativeTime date={saved.updatedAt} />
          </>
        ) : (
          <span className={variable.required ? 'text-warning' : undefined}>
            {variable.required ? t.noValueRequired : t.noValue}
          </span>
        )}
      </span>
      <span className="flex gap-1">
        <Button
          variant="outline"
          size="sm"
          aria-label={saved ? t.replaceValueOf(variable.name) : t.setValueOf(variable.name)}
          onClick={onSetValue}
        >
          <KeyRoundIcon /> {saved ? t.replaceValue : t.setValue}
        </Button>
        {saved && (
          <Popconfirm
            title={t.clearTitle(variable.name)}
            description={t.clearText}
            confirmLabel={t.clear}
            cancelLabel={t.cancel}
            destructive
            align="end"
            onConfirm={async () => {
              try {
                await clear.mutateAsync({ toolId: tool.id, name: variable.name })
                toast.success(t.cleared)
              } catch (error) {
                toast.error(toolErrorMessage(error, t.failed))
              }
            }}
          >
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t.clearValueOf(variable.name)}
            >
              <Trash2Icon />
            </Button>
          </Popconfirm>
        )}
      </span>
    </li>
  )
}

function ToolDialog({
  configId,
  draft,
  onClose,
}: {
  configId: number
  draft: ToolDraft | null
  onClose: () => void
}) {
  const t = useT().tools
  const tool = draft !== null && draft !== 'new' ? draft.tool : null
  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tool ? t.editTitle(tool.name) : t.createTitle}</DialogTitle>
          <DialogDescription>
            {tool && tool.source !== 'custom' ? t.instructionsOnly : t.formHint}
          </DialogDescription>
        </DialogHeader>
        {draft !== null && (
          <ToolForm key={tool?.id ?? 'new'} configId={configId} tool={tool} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Types one variable's value: sent once, stored encrypted, never shown again. */
function ValueDialog({
  configId,
  draft,
  onClose,
}: {
  configId: number
  draft: ValueDraft | null
  onClose: () => void
}) {
  const t = useT().tools
  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{draft ? t.valueTitle(draft.variable.name) : t.setValue}</DialogTitle>
          <DialogDescription>{t.valueHint}</DialogDescription>
        </DialogHeader>
        {draft && (
          <ValueForm
            key={`${draft.tool.id}:${draft.variable.name}`}
            configId={configId}
            draft={draft}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ValueForm({
  configId,
  draft,
  onDone,
}: {
  configId: number
  draft: ValueDraft
  onDone: () => void
}) {
  const t = useT().tools
  const save = useSaveToolValue(configId)
  const form = useAppForm({
    defaultValues: { value: '' },
    validators: {
      onSubmit: z.object({
        value: z
          .string()
          .min(1, t.valueRequired)
          .max(TOOL_VALUE_MAX_LENGTH, t.valueTooLong(TOOL_VALUE_MAX_LENGTH)),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await save.mutateAsync({
          toolId: draft.tool.id,
          name: draft.variable.name,
          value: value.value,
        })
        toast.success(t.valueSaved(draft.variable.name))
        onDone()
      } catch (error) {
        toast.error(toolErrorMessage(error, t.failed))
      }
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="value">
          {(field) => (
            <field.PasswordField
              label={draft.variable.name}
              description={draft.variable.description ?? undefined}
              autoComplete="off"
              maxLength={TOOL_VALUE_MAX_LENGTH}
            />
          )}
        </form.AppField>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {t.cancel}
          </Button>
          <form.SubmitButton>{t.saveValue}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}
