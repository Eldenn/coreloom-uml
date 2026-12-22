// The side panel of a node of the code graph: its name and sentence (plain text, as written: never
// read as Markdown, never turned into links), which the owner may rewrite; its routes, its fields,
// the calls of a process (sorted by name: the map does not hold their order), the files it is in
// with a link to GitHub at the map's commit, and its code, read on demand.
import { ExternalLinkIcon, FileCodeIcon, PencilIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { CodeSource } from '@/code-graph/code-source'
import { ModelElementBadge } from '@/code-graph/model-element-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAppForm } from '@/components/ui/form'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { getErrorMessage } from '@/lib/client'
import { type CodeTarget, useCodeGraphNode, useUpdateCodeGraphText } from '@/lib/code-graph'
import {
  type CodeGraphFullNode,
  type CodeGraphProcess,
  type CodeGraphText,
  githubFileUrl,
  type GraphEntry,
  isFilePath,
  nodeFolder,
  pathLine,
  type StepTree,
  stepTree,
} from '@/lib/code-graph-view'
import { useT } from '@/lib/locale'

/** Where the map's code lives, to build a GitHub link at its commit. */
export interface MapOrigin {
  repositoryUrl: string | null
  commitSha: string | null
}

/**
 * `CODE_TEXT_LIMITS.nameMaxLength` and `.sentenceMaxLength` of the API
 * (`CODE_TEXT_NAME_MAX_LENGTH`, `CODE_TEXT_SENTENCE_MAX_LENGTH` in `packages/llm`): keep in step.
 */
const TEXT_MAX = { name: 80, sentence: 300 } as const

export function CodeNodeSheet({
  mapId,
  origin,
  nodeKey,
  entry,
  text,
  kindLabel,
  onClose,
  onCloseAutoFocus,
  children,
}: {
  mapId: number
  origin: MapOrigin
  /** The node shown; null: the panel is closed. */
  nodeKey: string | null
  entry: GraphEntry | undefined
  text: CodeGraphText | undefined
  kindLabel: string
  onClose: () => void
  /** Radix's focus back on close: prevented when a choice in the panel moves the focus itself. */
  onCloseAutoFocus?: (event: Event) => void
  /** What another layer says of the node (its requirements), under its sentence. */
  children?: React.ReactNode
}) {
  const name = text?.name ?? entry?.node?.name ?? entry?.process?.name ?? nodeKey ?? ''
  return (
    <Sheet
      open={nodeKey !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent
        data-code-node-panel=""
        className="w-full overflow-y-auto sm:max-w-2xl"
        {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      >
        {nodeKey !== null && (
          <NodePanel
            key={nodeKey}
            mapId={mapId}
            origin={origin}
            nodeKey={nodeKey}
            entry={entry}
            text={text}
            name={name}
            kindLabel={kindLabel}
          >
            {children}
          </NodePanel>
        )}
      </SheetContent>
    </Sheet>
  )
}

function NodePanel({
  mapId,
  origin,
  nodeKey,
  entry,
  text,
  name,
  kindLabel,
  children,
}: {
  mapId: number
  origin: MapOrigin
  nodeKey: string
  entry: GraphEntry | undefined
  text: CodeGraphText | undefined
  name: string
  kindLabel: string
  children?: React.ReactNode
}) {
  const t = useT().codeGraph.panel
  const [target, setTarget] = React.useState<CodeTarget | null>(null)
  // The same query as the details below: read once, shared.
  const element = useCodeGraphNode(mapId, nodeKey).data?.element

  return (
    <>
      <SheetHeader className="pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle className="break-words">{name}</SheetTitle>
          <ModelElementBadge element={element} />
        </div>
        <SheetDescription className="flex flex-wrap items-center gap-x-2">
          <span>{kindLabel}</span>
          <span aria-hidden>·</span>
          <span className="sr-only">{t.key}</span>
          <code className="font-mono text-[12px] break-all">{nodeKey}</code>
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 px-4 pb-6">
        <SentenceSection mapId={mapId} text={text} />
        {children}
        <NodeDetails
          mapId={mapId}
          origin={origin}
          nodeKey={nodeKey}
          entry={entry}
          target={target}
          onShowCode={setTarget}
        />
        <CodeSource mapId={mapId} target={target} />
      </div>
    </>
  )
}

/** What the opened level says of the node: its route or routes, fields, calls and files. */
function NodeDetails({
  mapId,
  origin,
  nodeKey,
  entry,
  target,
  onShowCode,
}: {
  mapId: number
  origin: MapOrigin
  nodeKey: string
  entry: GraphEntry | undefined
  target: CodeTarget | null
  onShowCode: (target: CodeTarget) => void
}) {
  const t = useT().codeGraph.panel
  const level = useCodeGraphNode(mapId, nodeKey)
  if (level.isPending) return <Skeleton className="h-24 w-full" aria-label={t.loading} />
  if (level.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>{t.loadFailed}</AlertDescription>
      </Alert>
    )
  const node = level.data.node ?? undefined
  // A process is not a node: its key opens a level that holds it alone.
  const process = entry?.process ?? (node ? undefined : level.data.processes[0])
  const routes = level.data.processes.filter((item) => item.route && item.key !== process?.key)
  return (
    <>
      {process?.route && (
        <Section title={t.route}>
          <code className="font-mono text-[13px] break-all text-foreground">
            {process.route.method} {process.route.path}
          </code>
        </Section>
      )}
      {routes.length > 0 && <RouteList routes={routes} />}
      {node?.fields && node.fields.length > 0 && <FieldList fields={node.fields} />}
      {process && <ProcessSteps process={process} />}
      <CodeLinks
        node={node}
        targets={codeTargets(node, process)}
        origin={origin}
        target={target}
        onShowCode={onShowCode}
      />
    </>
  )
}

function RouteList({ routes }: { routes: readonly CodeGraphProcess[] }) {
  const t = useT().codeGraph.panel
  return (
    <Section title={t.routes}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {routes.map((item) => (
          <li key={item.key} className="text-[13px]">
            <code className="font-mono break-all text-foreground">
              {item.route?.method} {item.route?.path}
            </code>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function FieldList({ fields }: { fields: NonNullable<CodeGraphFullNode['fields']> }) {
  const t = useT().codeGraph.panel
  return (
    <Section title={t.fields}>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {fields.map((field) => (
          <li key={field.key} className="flex flex-wrap gap-x-2 text-[13px]">
            <code className="font-mono text-foreground">{field.name}</code>
            {field.type && <span className="font-mono text-muted-foreground">{field.type}</span>}
            {field.nullable && <span className="text-muted-foreground">{t.nullable}</span>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** The node's folder, then each file it is in, with its code on demand and its page on GitHub. */
function CodeLinks({
  node,
  targets,
  origin,
  target,
  onShowCode,
}: {
  node: CodeGraphFullNode | undefined
  targets: readonly CodeTarget[]
  origin: MapOrigin
  target: CodeTarget | null
  onShowCode: (target: CodeTarget) => void
}) {
  const t = useT().codeGraph.panel
  const folder = node ? nodeFolder(node) : null
  return (
    <Section title={t.links}>
      {targets.length === 0 && folder === null ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t.noLinks}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {folder !== null && (
            <li className="font-mono text-[13px] break-all text-foreground">{folder}</li>
          )}
          {targets.map((item) => (
            <CodeLink
              key={pathLine(item.path, item.line)}
              target={item}
              origin={origin}
              shown={target?.path === item.path && target.line === item.line}
              onShow={() => {
                onShowCode(item)
              }}
            />
          ))}
        </ul>
      )}
    </Section>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="m-0 text-[13px] font-semibold text-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

/** The files a node or a process is in, each once: the node's own, then each step's. */
function codeTargets(
  node: { kind: string; path?: string; line?: number } | undefined,
  process: CodeGraphProcess | undefined,
): CodeTarget[] {
  // A node that stands for a folder has no file to show (the API answers 404 for one).
  const own = node && nodeFolder(node) === null ? [node] : []
  const all = [...own, ...(process?.steps ?? [])].flatMap((item) =>
    item.path !== undefined && isFilePath(item.path)
      ? [{ path: item.path, ...(item.line ? { line: item.line } : {}) }]
      : [],
  )
  const seen = new Set<string>()
  return all.filter((item) => {
    const id = pathLine(item.path, item.line)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

function CodeLink({
  target,
  origin,
  shown,
  onShow,
}: {
  target: CodeTarget
  origin: MapOrigin
  shown: boolean
  onShow: () => void
}) {
  const t = useT().codeGraph.panel
  const where = pathLine(target.path, target.line)
  const github = githubFileUrl(origin.repositoryUrl, origin.commitSha, target.path, target.line)
  return (
    <li className="flex min-w-0 items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="h-auto min-w-0 justify-start py-1 font-mono text-[12.5px] break-all whitespace-normal"
        aria-pressed={shown}
        aria-label={t.showCode(where)}
        onClick={onShow}
      >
        <FileCodeIcon aria-hidden />
        <span className="min-w-0 text-left">{where}</span>
      </Button>
      {github && (
        <Button variant="ghost" size="icon-sm" asChild>
          <a href={github} target="_blank" rel="noopener noreferrer" aria-label={t.onGithub(where)}>
            <ExternalLinkIcon aria-hidden />
          </a>
        </Button>
      )}
    </li>
  )
}

/** The calls under the entry, nested, never numbered: their order is by name, not by call. */
function ProcessSteps({ process }: { process: CodeGraphProcess }) {
  const t = useT().codeGraph.panel
  const tree = stepTree(process.steps)
  return (
    <Section title={t.steps}>
      <p className="m-0 text-[12.5px] text-muted-foreground">{t.stepsOrder}</p>
      <StepList trees={tree} />
      {process.truncated && <p className="m-0 text-[12.5px] text-muted-foreground">{t.stepsCut}</p>}
    </Section>
  )
}

function StepList({ trees }: { trees: readonly StepTree[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1 border-l border-border-subtle py-0 pl-3">
      {trees.map((tree, index) => (
        // A step may be called from two places of the tree: its key is not unique among cousins,
        // its place among siblings is.
        <li key={`${tree.step.key}-${String(index)}`} className="flex flex-col gap-1">
          <span className="font-mono text-[12.5px] break-all text-foreground">
            {tree.step.name}
          </span>
          {tree.children.length > 0 && <StepList trees={tree.children} />}
        </li>
      ))}
    </ul>
  )
}

/** The sentence as written, who wrote it, and the owner's edit of the name and sentence. */
function SentenceSection({ mapId, text }: { mapId: number; text: CodeGraphText | undefined }) {
  const t = useT().codeGraph.panel
  const [editing, setEditing] = React.useState(false)
  if (!text)
    return (
      <Section title={t.sentence}>
        <p className="m-0 text-[13px] text-muted-foreground">{t.noSentence}</p>
      </Section>
    )
  return (
    <Section title={t.sentence}>
      {editing ? (
        <TextForm
          mapId={mapId}
          text={text}
          onDone={() => {
            setEditing(false)
          }}
        />
      ) : (
        <>
          {/* Plain text: React escapes it, and nothing here reads Markdown or makes links. */}
          <p
            data-testid="code-node-sentence"
            className="m-0 text-[14px] whitespace-pre-wrap text-foreground"
          >
            {text.sentence}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
            <span>
              {text.origin === 'owner' || !text.provider
                ? t.byOwner
                : t.byModel(text.provider.model)}
            </span>
            {text.stale && <Badge variant="warning">{t.stale}</Badge>}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(true)
              }}
            >
              <PencilIcon aria-hidden />
              {t.edit}
            </Button>
          </div>
        </>
      )}
    </Section>
  )
}

function TextForm({
  mapId,
  text,
  onDone,
}: {
  mapId: number
  text: CodeGraphText
  onDone: () => void
}) {
  const t = useT().codeGraph.panel
  const update = useUpdateCodeGraphText(mapId)
  const form = useAppForm({
    defaultValues: { name: text.name, sentence: text.sentence },
    validators: {
      onSubmit: z.object({
        name: z
          .string()
          .trim()
          .min(1, t.nameRequired)
          .max(TEXT_MAX.name, t.nameTooLong(TEXT_MAX.name)),
        sentence: z
          .string()
          .trim()
          .min(1, t.sentenceRequired)
          .max(TEXT_MAX.sentence, t.sentenceTooLong(TEXT_MAX.sentence)),
      }),
    },
    onSubmit: async ({ value }) => {
      try {
        await update.mutateAsync({
          id: text.id,
          name: value.name.trim(),
          sentence: value.sentence.trim(),
        })
        toast.success(t.saved)
        onDone()
      } catch (error) {
        toast.error(getErrorMessage(error, t.saveFailed))
      }
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="name">
          {(field) => <field.TextField label={t.name} autoComplete="off" />}
        </form.AppField>
        <form.AppField name="sentence">
          {(field) => <field.TextareaField label={t.sentence} maxCount={TEXT_MAX.sentence} />}
        </form.AppField>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onDone}>
            {t.cancel}
          </Button>
          <form.SubmitButton size="sm">{t.save}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  )
}
