// Attaching a tool: the built-in ones first (Coreloom UML's own MCP server, the GitHub CLI), then
// the tools of the approved catalog, searched by the API (`GET /tools`). A tool whose slug the
// configuration already uses asks for another one before it is attached.
import * as React from 'react'
import { z } from 'zod'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useAppForm } from '@/components/ui/form'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import {
  type AgentToolItem,
  type BuiltinTool,
  builtinTools,
  TOOL_SLUG,
  TOOL_SLUG_MAX_LENGTH,
} from '@/lib/agent-tool-fields'
import {
  type CatalogTool,
  errorStatus,
  toolErrorMessage,
  useCatalogTools,
  useCreateTool,
} from '@/lib/agent-tools'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'

/** cmdk keeps every item, in the order they come: the API already searched and ordered them. */
const keepOrder = () => 1

export function ToolPicker({
  configId,
  tools,
  open,
  onOpenChange,
}: {
  configId: number
  tools: AgentToolItem[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT().tools
  const [search, setSearch] = React.useState('')
  const deferred = React.useDeferredValue(search.trim())
  const catalog = useCatalogTools(deferred, open)
  const create = useCreateTool(configId)
  const [renaming, setRenaming] = React.useState<CatalogTool | null>(null)
  const taken = new Set(tools.map((tool) => tool.slug))
  const attached = new Set(tools.flatMap((tool) => (tool.registry ? [tool.registry.name] : [])))

  const close = () => {
    setSearch('')
    onOpenChange(false)
  }

  const addBuiltin = (tool: BuiltinTool) => {
    create.mutate(
      { builtin: tool.slug },
      {
        onSuccess: () => {
          toast.success(t.added(tool.name))
          close()
        },
        onError: (error) => toast.error(toolErrorMessage(error, t.failed)),
      },
    )
  }

  const addCatalog = (tool: CatalogTool) => {
    if (taken.has(tool.tool.slug)) {
      setRenaming(tool)
      return
    }
    create.mutate(
      { catalogTool: tool.id },
      {
        onSuccess: () => {
          toast.success(t.added(tool.title ?? tool.tool.name))
          close()
        },
        onError: (error) => {
          if (errorStatus(error) === 409) setRenaming(tool)
          else toast.error(toolErrorMessage(error, t.failed))
        },
      },
    )
  }

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setSearch('')
          onOpenChange(next)
        }}
        title={t.pickerTitle}
        description={t.pickerDescription}
        className="sm:max-w-[640px]"
        filter={keepOrder}
      >
        <CommandInput placeholder={t.pickerSearch} value={search} onValueChange={setSearch} />
        <CommandList
          key={deferred}
          className="max-h-[min(60vh,32rem)]"
          aria-busy={create.isPending || catalog.isFetching || undefined}
        >
          <PickerItems
            search={deferred}
            catalog={catalog}
            taken={taken}
            attached={attached}
            busy={create.isPending}
            onBuiltin={addBuiltin}
            onCatalog={addCatalog}
          />
        </CommandList>
        <p className="m-0 border-t border-border px-4 py-2 text-[12px] text-muted-foreground">
          {t.catalogSource}
        </p>
      </CommandDialog>
      <RenameDialog
        tool={renaming}
        taken={taken}
        onClose={() => {
          setRenaming(null)
        }}
        onRename={async (slug) => {
          if (!renaming) return
          await create.mutateAsync({ catalogTool: renaming.id, slug })
          toast.success(t.added(renaming.title ?? renaming.tool.name))
          setRenaming(null)
          close()
        }}
      />
    </>
  )
}

/** The built-in tools the search finds, then the catalog's answer. */
function PickerItems({
  search,
  catalog,
  taken,
  attached,
  busy,
  onBuiltin,
  onCatalog,
}: {
  search: string
  catalog: ReturnType<typeof useCatalogTools>
  taken: Set<string>
  attached: Set<string>
  busy: boolean
  onBuiltin: (tool: BuiltinTool) => void
  onCatalog: (tool: CatalogTool) => void
}) {
  const t = useT().tools
  const builtins = builtinTools(search, useFeature('agent-github'))
  const rows = catalog.data?.data ?? []
  return (
    <>
      {builtins.length > 0 && (
        <CommandGroup heading={t.builtinGroup}>
          {builtins.map((tool) => (
            <CommandItem
              key={tool.slug}
              value={tool.slug}
              disabled={taken.has(tool.slug) || busy}
              onSelect={() => {
                onBuiltin(tool)
              }}
              className="flex-col items-start gap-0.5"
            >
              <span className="flex w-full flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{tool.name}</span>
                <Badge variant="outline">{t.kinds[tool.kind]}</Badge>
                {taken.has(tool.slug) && (
                  <Badge variant="secondary" className="ml-auto">
                    {t.attached}
                  </Badge>
                )}
              </span>
              <span className="line-clamp-2 text-[12.5px] text-muted-foreground">
                {t.builtinDescriptions[tool.slug]}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      <CommandGroup heading={t.catalogGroup}>
        {catalog.isPending && (
          <p className="m-0 flex items-center gap-2 px-2 py-4 text-[13px] text-muted-foreground">
            <Spinner /> {t.catalogLoading}
          </p>
        )}
        {catalog.isError && (
          <p className="m-0 px-2 py-4 text-[13px] text-destructive">{t.catalogFailed}</p>
        )}
        {catalog.isSuccess && rows.length === 0 && (
          <p className="m-0 px-2 py-4 text-[13px] text-muted-foreground">
            {search === '' ? t.catalogEmpty : t.catalogNoMatch}
          </p>
        )}
        {rows.map((tool) => {
          const isAttached = attached.has(tool.registryName)
          return (
            <CommandItem
              key={tool.id}
              value={String(tool.id)}
              disabled={isAttached || busy}
              onSelect={() => {
                onCatalog(tool)
              }}
              className="flex-col items-start gap-0.5"
            >
              <span className="flex w-full flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{tool.title ?? tool.tool.name}</span>
                <Badge variant="outline">{t.kinds[tool.tool.kind]}</Badge>
                <Badge variant="secondary">{tool.version}</Badge>
                {isAttached && (
                  <Badge variant="secondary" className="ml-auto">
                    {t.attached}
                  </Badge>
                )}
              </span>
              <span className="font-mono text-[11.5px] text-muted-foreground">
                {tool.registryName}
              </span>
              {tool.description && (
                <span className="line-clamp-2 text-[12.5px] text-muted-foreground">
                  {tool.description}
                </span>
              )}
            </CommandItem>
          )
        })}
      </CommandGroup>
    </>
  )
}

/** A tool of the catalog whose slug is taken: attached under another one. */
function RenameDialog({
  tool,
  taken,
  onClose,
  onRename,
}: {
  tool: CatalogTool | null
  taken: Set<string>
  onClose: () => void
  onRename: (slug: string) => Promise<void>
}) {
  const t = useT().tools
  return (
    <Dialog
      open={tool !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.renameTitle}</DialogTitle>
          <DialogDescription>{tool ? t.renameText(tool.tool.slug) : ''}</DialogDescription>
        </DialogHeader>
        {tool && (
          <RenameForm
            key={tool.id}
            initial={`${tool.tool.slug}-2`}
            taken={taken}
            onCancel={onClose}
            onRename={onRename}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({
  initial,
  taken,
  onCancel,
  onRename,
}: {
  initial: string
  taken: Set<string>
  onCancel: () => void
  onRename: (slug: string) => Promise<void>
}) {
  const t = useT().tools
  const form = useAppForm({
    defaultValues: { slug: initial },
    validators: {
      onSubmit: z.object({
        slug: z
          .string()
          .trim()
          .min(1, t.required)
          .max(TOOL_SLUG_MAX_LENGTH, t.tooLong(TOOL_SLUG_MAX_LENGTH))
          .regex(TOOL_SLUG, t.slugInvalid)
          .refine((slug) => !taken.has(slug), t.slugTaken),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await onRename(value.slug.trim())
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
        <form.AppField name="slug">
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
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t.cancel}
          </Button>
          <form.SubmitButton>{t.attach}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}
