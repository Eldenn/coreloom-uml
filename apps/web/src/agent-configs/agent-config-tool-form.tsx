// The fields of one tool. A tool the owner types (custom) has every field of its kind: an MCP
// server started from a package pinned to an exact version or from a command, a remote MCP
// server, or an HTTP API, with the variables it needs and the headers built from them. A
// built-in tool or a tool of the catalog only takes new instructions. The API checks the whole
// tool again with the catalog's schema.
import * as React from 'react'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { useAppForm, withForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import {
  type AgentToolItem,
  type CustomToolKind,
  formatHeaders,
  lines,
  mergeEnv,
  PACKAGE_REGISTRIES,
  type PackageRegistry,
  parseHeaders,
  TOOL_COMMAND,
  TOOL_ENV_NAME,
  TOOL_INSTRUCTIONS_MAX_LENGTH,
  TOOL_KINDS,
  TOOL_LIST_MAX,
  TOOL_NAME_MAX_LENGTH,
  TOOL_SLUG,
  TOOL_SLUG_MAX_LENGTH,
  toolSlug,
} from '@/lib/agent-tool-fields'
import {
  type CustomToolFields,
  errorStatus,
  toolErrorMessage,
  useCreateTool,
  useUpdateTool,
} from '@/lib/agent-tools'
import { useT } from '@/lib/locale'
import type { Messages } from '@/messages'

type Launch = 'package' | 'command'

interface ToolValues {
  kind: CustomToolKind
  name: string
  slug: string
  instructions: string
  launch: Launch
  registryType: PackageRegistry
  identifier: string
  version: string
  command: string
  args: string
  url: string
  openapiUrl: string
  headers: string
  env: string[]
}

const EMPTY_VALUES: ToolValues = {
  kind: 'mcp-stdio',
  name: '',
  slug: '',
  instructions: '',
  launch: 'package',
  registryType: 'npm',
  identifier: '',
  version: '',
  command: '',
  args: '',
  url: '',
  openapiUrl: '',
  headers: '',
  env: [],
}

/** How a local server starts, as the form's fields. */
function launchValues(tool: Extract<AgentToolItem, { kind: 'mcp-stdio' }>) {
  return {
    launch: tool.package ? 'package' : 'command',
    registryType: tool.package?.registryType ?? 'npm',
    identifier: tool.package?.identifier ?? '',
    version: tool.package?.version ?? '',
    command: tool.command ?? '',
    args: tool.args.join('\n'),
  } satisfies Partial<ToolValues>
}

function toValues(tool: AgentToolItem | null): ToolValues {
  // A command line tool is built in: it only gets the instructions form.
  if (!tool || tool.kind === 'cli') return EMPTY_VALUES
  const base = {
    ...EMPTY_VALUES,
    kind: tool.kind,
    name: tool.name,
    slug: tool.slug,
    instructions: tool.instructions ?? '',
    env: tool.env.map((variable) => variable.name),
  }
  if (tool.kind === 'mcp-stdio') return { ...base, ...launchValues(tool) }
  return {
    ...base,
    url: tool.url ?? '',
    openapiUrl: tool.kind === 'api' ? (tool.openapiUrl ?? '') : '',
    headers: formatHeaders(tool.headers),
  }
}

/** The tool the API takes from the form's values, with only the fields of its kind. */
function toFields(value: ToolValues, before: AgentToolItem | null): CustomToolFields {
  const { headers } = parseHeaders(value.headers)
  const common = {
    kind: value.kind,
    name: value.name.trim(),
    slug: value.slug.trim(),
    instructions: value.instructions.trim() || null,
  }
  if (value.kind === 'mcp-stdio') {
    const fromPackage = value.launch === 'package'
    return {
      ...common,
      env: mergeEnv(value.env, [], before?.env),
      package: fromPackage
        ? {
            registryType: value.registryType,
            identifier: value.identifier.trim(),
            version: value.version.trim(),
          }
        : null,
      command: fromPackage ? null : value.command.trim(),
      args: lines(value.args),
    }
  }
  return {
    ...common,
    env: mergeEnv(value.env, headers, before?.env),
    url: value.url.trim(),
    headers,
    ...(value.kind === 'api' ? { openapiUrl: value.openapiUrl.trim() || null } : {}),
  }
}

type ToolMessages = Messages['tools']

/** The issues of the fields that depend on the kind and on how a server starts. */
function kindIssues(value: ToolValues, t: ToolMessages) {
  const issues: { path: keyof ToolValues; message: string }[] = []
  const isUrl = (text: string) =>
    /^https:\/\/\S+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/\S*)?$/.test(text)
  if (value.kind === 'mcp-stdio') {
    if (value.launch === 'package') {
      if (value.identifier.trim() === '') issues.push({ path: 'identifier', message: t.required })
      if (!/^[0-9][0-9A-Za-z.+-]*$/.test(value.version.trim()))
        issues.push({ path: 'version', message: t.versionExact })
    } else if (!TOOL_COMMAND.test(value.command.trim())) {
      issues.push({ path: 'command', message: t.commandInvalid })
    }
    if (lines(value.args).length > TOOL_LIST_MAX)
      issues.push({ path: 'args', message: t.tooMany(TOOL_LIST_MAX) })
    return issues
  }
  if (!isUrl(value.url.trim())) issues.push({ path: 'url', message: t.urlInvalid })
  if (value.kind === 'api' && value.openapiUrl.trim() !== '' && !isUrl(value.openapiUrl.trim()))
    issues.push({ path: 'openapiUrl', message: t.urlInvalid })
  const { headers, invalid } = parseHeaders(value.headers)
  if (invalid[0]) issues.push({ path: 'headers', message: t.headerInvalid(invalid[0]) })
  else if (headers.length > TOOL_LIST_MAX)
    issues.push({ path: 'headers', message: t.tooMany(TOOL_LIST_MAX) })
  return issues
}

function useToolSchema() {
  const t = useT().tools
  const required = (max: number) => z.string().trim().min(1, t.required).max(max, t.tooLong(max))
  return z
    .object({
      kind: z.enum(TOOL_KINDS),
      name: required(TOOL_NAME_MAX_LENGTH),
      slug: required(TOOL_SLUG_MAX_LENGTH).regex(TOOL_SLUG, t.slugInvalid),
      instructions: z
        .string()
        .trim()
        .max(TOOL_INSTRUCTIONS_MAX_LENGTH, t.tooLong(TOOL_INSTRUCTIONS_MAX_LENGTH))
        .refine((text) => !text.includes('\n'), t.oneLine),
      launch: z.enum(['package', 'command']),
      registryType: z.enum(PACKAGE_REGISTRIES),
      identifier: z.string().max(200, t.tooLong(200)),
      version: z.string().max(100, t.tooLong(100)),
      command: z.string().max(200, t.tooLong(200)),
      args: z.string(),
      url: z.string().max(2000, t.tooLong(2000)),
      openapiUrl: z.string().max(2000, t.tooLong(2000)),
      headers: z.string(),
      env: z
        .array(z.string())
        .max(TOOL_LIST_MAX, t.tooMany(TOOL_LIST_MAX))
        .refine((names) => names.every((name) => TOOL_ENV_NAME.test(name)), t.envInvalid),
    })
    .superRefine((value, ctx) => {
      for (const issue of kindIssues(value, t))
        ctx.addIssue({ code: 'custom', path: [issue.path], message: issue.message })
    })
}

/** The form of one tool, saved through the API: a new custom tool, or a change to a stored one. */
export function ToolForm({
  configId,
  tool,
  onDone,
}: {
  configId: number
  /** `null` for a new custom tool. */
  tool: AgentToolItem | null
  onDone: () => void
}) {
  if (tool && tool.source !== 'custom')
    return <InstructionsForm configId={configId} tool={tool} onDone={onDone} />
  return <CustomToolForm configId={configId} tool={tool} onDone={onDone} />
}

function InstructionsForm({
  configId,
  tool,
  onDone,
}: {
  configId: number
  tool: AgentToolItem
  onDone: () => void
}) {
  const t = useT().tools
  const update = useUpdateTool(configId)
  const form = useAppForm({
    defaultValues: { instructions: tool.instructions ?? '' },
    validators: {
      onSubmit: z.object({
        instructions: z
          .string()
          .trim()
          .max(TOOL_INSTRUCTIONS_MAX_LENGTH, t.tooLong(TOOL_INSTRUCTIONS_MAX_LENGTH))
          .refine((text) => !text.includes('\n'), t.oneLine),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await update.mutateAsync({
          toolId: tool.id,
          tool: { instructions: value.instructions.trim() || null },
        })
        toast.success(t.saved)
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
        <form.AppField name="instructions">
          {(field) => (
            <field.TextareaField
              label={t.instructions}
              description={t.instructionsHint}
              rows={3}
              maxCount={TOOL_INSTRUCTIONS_MAX_LENGTH}
            />
          )}
        </form.AppField>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {t.cancel}
          </Button>
          <form.SubmitButton>{t.save}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}

function CustomToolForm({
  configId,
  tool,
  onDone,
}: {
  configId: number
  tool: AgentToolItem | null
  onDone: () => void
}) {
  const t = useT().tools
  const schema = useToolSchema()
  const create = useCreateTool(configId)
  const update = useUpdateTool(configId)
  // A new tool's slug follows its name until the user types one.
  const slugEdited = React.useRef(tool !== null)
  const form = useAppForm({
    defaultValues: toValues(tool),
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      try {
        const fields = toFields(value, tool)
        if (tool) await update.mutateAsync({ toolId: tool.id, tool: fields })
        else await create.mutateAsync({ tool: fields })
        toast.success(t.saved)
        onDone()
      } catch (error) {
        toast.error(errorStatus(error) === 409 ? t.slugTaken : toolErrorMessage(error, t.failed))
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
        {!tool && (
          <form.AppField name="kind">
            {(field) => (
              <field.SegmentedField
                label={t.kind}
                fullWidth
                options={TOOL_KINDS.map((kind) => ({ value: kind, label: t.kinds[kind] }))}
              />
            )}
          </form.AppField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField
            name="name"
            listeners={{
              onChange: ({ value }) => {
                if (!slugEdited.current) form.setFieldValue('slug', toolSlug(value))
              },
            }}
          >
            {(field) => <field.TextField label={t.name} maxLength={TOOL_NAME_MAX_LENGTH} />}
          </form.AppField>
          <form.AppField
            name="slug"
            listeners={{
              onChange: () => {
                slugEdited.current = true
              },
            }}
          >
            {(field) => (
              <field.TextField
                label={t.slug}
                description={t.slugHint}
                maxLength={TOOL_SLUG_MAX_LENGTH}
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="instructions">
          {(field) => (
            <field.TextareaField
              label={t.instructions}
              description={t.instructionsHint}
              rows={2}
              maxCount={TOOL_INSTRUCTIONS_MAX_LENGTH}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => [state.values.kind, state.values.launch] as const}>
          {([kind, launch]) =>
            kind === 'mcp-stdio' ? (
              <StdioFields form={form} launch={launch} />
            ) : (
              <RemoteFields form={form} kind={kind} />
            )
          }
        </form.Subscribe>
        <form.AppField name="env">
          {(field) => (
            <field.TagsField
              label={t.variables}
              description={t.variablesHint}
              placeholder={t.variablesPlaceholder}
              maxTags={TOOL_LIST_MAX}
              transform={(tag) =>
                tag
                  .trim()
                  .toUpperCase()
                  .replace(/[^A-Z0-9_]/g, '_')
              }
            />
          )}
        </form.AppField>
        <p className="m-0 text-[12.5px] text-muted-foreground">{t.unverifiedHint}</p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {t.cancel}
          </Button>
          <form.SubmitButton>{t.save}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}

/** How a local server starts: from a pinned package or a command, with fixed arguments. */
const StdioFields = withForm({
  defaultValues: EMPTY_VALUES,
  props: { launch: 'package' as Launch },
  render: function StdioFieldsRender({ form, launch }) {
    const t = useT().tools
    return (
      <>
        <form.AppField name="launch">
          {(field) => (
            <field.SegmentedField
              label={t.launch}
              options={[
                { value: 'package', label: t.launchPackage },
                { value: 'command', label: t.launchCommand },
              ]}
            />
          )}
        </form.AppField>
        {launch === 'package' ? (
          <div className="grid gap-4 sm:grid-cols-[9rem_1fr_9rem]">
            <form.AppField name="registryType">
              {(field) => (
                <field.SelectField
                  label={t.registryType}
                  options={PACKAGE_REGISTRIES.map((registry) => ({
                    value: registry,
                    label: t.registries[registry],
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="identifier">
              {(field) => (
                <field.TextField
                  label={t.identifier}
                  placeholder="@modelcontextprotocol/server-github"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
            <form.AppField name="version">
              {(field) => (
                <field.TextField
                  label={t.version}
                  description={t.versionHint}
                  placeholder="1.2.3"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
          </div>
        ) : (
          <form.AppField name="command">
            {(field) => (
              <field.TextField
                label={t.command}
                description={t.commandHint}
                placeholder="./bin/mcp-server"
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
        )}
        <form.AppField name="args">
          {(field) => (
            <field.TextareaField
              label={t.args}
              description={t.argsHint}
              rows={2}
              spellCheck={false}
            />
          )}
        </form.AppField>
      </>
    )
  },
})

/** Where a remote server or an API is, and the headers its requests carry. */
const RemoteFields = withForm({
  defaultValues: EMPTY_VALUES,
  props: { kind: 'mcp-http' as CustomToolKind },
  render: function RemoteFieldsRender({ form, kind }) {
    const t = useT().tools
    return (
      <>
        <div className={kind === 'api' ? 'grid gap-4 sm:grid-cols-2' : 'grid gap-4'}>
          <form.AppField name="url">
            {(field) => (
              <field.TextField
                label={kind === 'api' ? t.apiUrl : t.serverUrl}
                placeholder={
                  kind === 'api' ? 'https://api.example.com/v1' : 'https://mcp.example.com/mcp'
                }
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
              />
            )}
          </form.AppField>
          {kind === 'api' && (
            <form.AppField name="openapiUrl">
              {(field) => (
                <field.TextField
                  label={t.openapiUrl}
                  description={t.openapiUrlHint}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
          )}
        </div>
        <form.AppField name="headers">
          {(field) => (
            <field.TextareaField
              label={t.headers}
              description={t.headersHint}
              placeholder="Authorization: Bearer $API_TOKEN"
              rows={2}
              spellCheck={false}
            />
          )}
        </form.AppField>
      </>
    )
  },
})
