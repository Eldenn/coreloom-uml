// One generation: its files and those of its held skills (tree, read-only viewer, download), what changed since the previous
// generation, the recommendations, the skills that fit or go against the rules held, and how to
// install the files in a repository with the CLI.
import { Link } from '@tanstack/react-router'
import {
  ArrowLeftIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  FolderIcon,
  KeyRoundIcon,
} from 'lucide-react'
import * as React from 'react'

import { RoleMatrixCard } from '@/agent-configs/agent-config-role-matrix'
import { GenerationToolsCard } from '@/agent-configs/agent-config-tool-files'
import { useLocalized } from '@/agent-configs/catalog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { CodeViewer } from '@/components/ui/code-viewer'
import { DiffViewer } from '@/components/ui/diff-viewer'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { Markdown } from '@/components/ui/markdown'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { TreeView, type TreeViewNode } from '@/components/ui/tree-view'
import {
  type AgentFile,
  type AgentGeneration,
  type AgentSkill,
  useGeneration,
  useGenerations,
  useGenerationSkillFiles,
} from '@/lib/agent-configs'
import { apiBaseUrl } from '@/lib/client'
import { downloadText } from '@/lib/download'
import { useT } from '@/lib/locale'

/** A file the page lists: a generated one, or one of a held skill, which `pull` installs. */
interface ShownFile {
  path: string
  kind: AgentFile['kind'] | 'skill'
  content: string
}

/** Files as a tree of folders, in the generation's order. */
function fileTree(files: ShownFile[], kinds: Partial<Record<string, string>>): TreeViewNode[] {
  const root: TreeViewNode[] = []
  for (const file of files) {
    const parts = file.path.split('/')
    let level = root
    parts.slice(0, -1).forEach((part, index) => {
      const id = `dir:${parts.slice(0, index + 1).join('/')}`
      let folder = level.find((node) => node.id === id)
      if (!folder) {
        folder = { id, label: part, icon: <FolderIcon />, children: [] }
        level.push(folder)
      }
      level = folder.children ?? []
    })
    const kind = kinds[file.kind]
    level.push({
      id: file.path,
      label: parts.at(-1) ?? file.path,
      icon: <FileIcon />,
      meta: kind ? <Badge variant="outline">{kind}</Badge> : undefined,
    })
  }
  return root
}

/** The MIME type of a generated file, by its extension; anything else is Markdown. */
const MIME_TYPES: Partial<Record<string, string>> = {
  json: 'application/json',
  toml: 'application/toml',
  cjs: 'text/javascript',
  sh: 'text/x-shellscript',
  py: 'text/x-python',
  txt: 'text/plain',
  js: 'text/javascript',
  rules: 'text/plain',
  yml: 'application/yaml',
}

function download(file: ShownFile) {
  // A Git hook has no extension: it is a shell script.
  const type = file.path.startsWith('.githooks/')
    ? 'text/x-shellscript'
    : (MIME_TYPES[file.path.split('.').at(-1) ?? ''] ?? 'text/markdown')
  downloadText(file.path.split('/').at(-1) ?? 'AGENTS.md', file.content, `${type};charset=utf-8`)
}

export function AgentConfigGeneration({
  configId,
  generationId,
  onBack,
  onSelect,
}: {
  configId: number
  generationId: number
  onBack: () => void
  onSelect: (id: number) => void
}) {
  const t = useT()
  const generation = useGeneration(configId, generationId)
  const generations = useGenerations(configId)
  const list = generations.data?.data ?? []
  // Newest first: the previous generation is the next one in the list.
  const index = list.findIndex((g) => g.id === generationId)
  const previousId = index < 0 ? null : (list.at(index + 1)?.id ?? null)
  const previous = useGeneration(configId, previousId)
  // The file the viewer shows: the tools card opens one there too.
  const [selected, setSelected] = React.useState<string | null>(null)
  const filesRef = React.useRef<HTMLDivElement>(null)

  const back = (
    <Button variant="ghost" className="w-fit" onClick={onBack}>
      <ArrowLeftIcon /> {t.agents.backToSummary}
    </Button>
  )

  if (generation.isPending)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Skeleton className="h-96 w-full" />
      </div>
    )
  if (generation.isError)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Alert variant="destructive">
          <AlertTitle>{t.agents.generationNotFound}</AlertTitle>
          <AlertDescription>
            <Button variant="outline" size="sm" onClick={() => void generation.refetch()}>
              {t.agents.retry}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    )

  const current = generation.data
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        {list.length > 1 && (
          <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
            {t.agents.history}
            <NativeSelect
              value={String(generationId)}
              onChange={(e) => {
                onSelect(Number(e.target.value))
              }}
            >
              {list.map((g) => (
                <NativeSelectOption key={g.id} value={String(g.id)}>
                  {t.agents.historyOption(g.id, g.revision)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
      </div>
      <div ref={filesRef} tabIndex={-1} className="scroll-mt-4 outline-none">
        <FilesCard
          configId={configId}
          generation={current}
          selected={selected}
          onSelectedChange={setSelected}
        />
      </div>
      <ChangesCard
        current={current}
        previous={previousId === null ? null : (previous.data ?? undefined)}
      />
      {current.recommendations.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t.agents.recommendationsTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {current.recommendations.map((recommendation) => (
              <section
                key={`${recommendation.target}:${recommendation.title}`}
                className="flex flex-col gap-1"
              >
                <p className="m-0 flex flex-wrap items-center gap-2 text-[14px] font-medium text-foreground">
                  {recommendation.title}
                  <Badge variant="secondary">{t.agents.targetNames[recommendation.target]}</Badge>
                </p>
                <Markdown>{recommendation.body}</Markdown>
              </section>
            ))}
          </CardContent>
        </Card>
      )}
      <RoleMatrixCard configId={configId} generation={current} />
      <GenerationToolsCard
        generation={current}
        onShowFile={(path) => {
          setSelected(path)
          filesRef.current?.scrollIntoView({ block: 'start' })
          filesRef.current?.focus({ preventScroll: true })
        }}
      />
      <SkillsCard skills={current.skills} onChooseSkills={onBack} />
      <InstallCard configId={configId} />
    </div>
  )
}

function FilesCard({
  configId,
  generation,
  selected,
  onSelectedChange,
}: {
  configId: number
  generation: AgentGeneration
  selected: string | null
  onSelectedChange: (path: string) => void
}) {
  const t = useT()
  const skillFiles = useGenerationSkillFiles(configId, generation.id)
  const files = React.useMemo<ShownFile[]>(
    () => [
      ...generation.files,
      ...(skillFiles.data ?? []).map((f) => ({ ...f, kind: 'skill' as const })),
    ],
    [generation.files, skillFiles.data],
  )
  const file = files.find((f) => f.path === selected) ?? files.at(0)
  const nodes = React.useMemo(
    () => fileTree(files, t.agents.fileKinds),
    [files, t.agents.fileKinds],
  )
  const folders = nodes.filter((node) => node.children).map((node) => node.id)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.generationTitle(generation.revision)}</CardTitle>
        <CardDescription>
          {t.agents.generatedAt} <RelativeTime date={generation.createdAt} />. {t.agents.filesHint}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-[minmax(12rem,16rem)_1fr]">
        <TreeView
          aria-label={t.agents.filesTitle}
          nodes={nodes}
          defaultExpanded={folders}
          selectionMode="single"
          selected={file?.path ?? null}
          onSelectedChange={(id) => {
            if (!id.startsWith('dir:')) onSelectedChange(id)
          }}
        />
        {file && (
          <div className="flex min-w-0 flex-col gap-2">
            <CodeViewer title={file.path} code={file.content} wrap maxHeight="32rem" />
            <Button
              variant="outline"
              className="w-fit"
              aria-label={t.agents.downloadFile(file.path)}
              onClick={() => {
                download(file)
              }}
            >
              <DownloadIcon /> {t.agents.download}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ChangesCard({
  current,
  previous,
}: {
  current: AgentGeneration
  /** `null` for the first generation, `undefined` while it loads. */
  previous: AgentGeneration | null | undefined
}) {
  const t = useT()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.changesTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Changes current={current} previous={previous} />
      </CardContent>
    </Card>
  )
}

function Changes({
  current,
  previous,
}: {
  current: AgentGeneration
  previous: AgentGeneration | null | undefined
}) {
  const t = useT()
  if (previous === undefined) return <Skeleton className="h-24 w-full" />
  if (previous === null)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.agents.noPrevious}</p>
  const contentOf = (generation: AgentGeneration, path: string) =>
    generation.files.find((f) => f.path === path)?.content
  const paths = [
    ...new Set([...previous.files.map((f) => f.path), ...current.files.map((f) => f.path)]),
  ]
  const changed = paths.filter((path) => contentOf(previous, path) !== contentOf(current, path))
  if (changed.length === 0)
    return <p className="m-0 text-[13px] text-muted-foreground">{t.agents.noChanges}</p>
  return changed.map((path) => (
    <DiffViewer
      key={path}
      title={path}
      before={contentOf(previous, path) ?? ''}
      after={contentOf(current, path) ?? ''}
      wrap
    />
  ))
}

/**
 * Third-party skills: links only, never a command to copy. When none fits, it says so and sends
 * the owner to the skills they can pick themselves (the summary's), never a list filled anyway.
 */
function SkillsCard({
  skills,
  onChooseSkills,
}: {
  skills: AgentGeneration['skills']
  onChooseSkills: () => void
}) {
  const t = useT()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.skillsTitle}</CardTitle>
        <CardDescription>{t.agents.skillsThirdParty}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {skills.compatible.length > 0 ? (
          <SkillList title={t.agents.skillsCompatible} skills={skills.compatible} />
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-sm text-muted-foreground">{t.agents.skillsNoneFit}</p>
            <Button variant="outline" size="sm" onClick={onChooseSkills}>
              {t.agents.skillsChoose}
            </Button>
          </div>
        )}
        {skills.conflicting.length > 0 && (
          <SkillList title={t.agents.skillsConflicting} skills={skills.conflicting} />
        )}
      </CardContent>
    </Card>
  )
}

function SkillList({ title, skills }: { title: string; skills: AgentSkill[] }) {
  const t = useT()
  const localized = useLocalized()
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="m-0 text-[14px] font-medium text-foreground">
        {title}
      </h3>
      <ItemGroup className="gap-2">
        {skills.map((skill) => (
          <Item key={skill.id} variant="outline" size="sm">
            <ItemContent>
              <ItemTitle>
                {skill.name}
                {skill.id !== skill.name && (
                  <code className="text-[12px] font-normal text-muted-foreground">{skill.id}</code>
                )}
              </ItemTitle>
              <ItemDescription>{localized(skill.description)}</ItemDescription>
              {skill.audits.length > 0 && (
                <p className="m-0 text-[13px] text-muted-foreground">
                  {t.agents.skillAudits(
                    skill.audits
                      .map((audit) => `${audit.provider} (${t.agents.auditRisks[audit.risk]})`)
                      .join(', '),
                  )}
                </p>
              )}
              {skill.reasons.length > 0 && (
                <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[13px] text-muted-foreground">
                  {skill.reasons.map((reason) => (
                    <li key={reason.slot}>
                      {t.agents.skillReason(
                        localized(reason.questionLabel),
                        localized(reason.yourAnswer),
                        localized(reason.skillExpects),
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </ItemContent>
            <ItemActions>
              <Button variant="outline" size="sm" asChild>
                <a
                  href={skill.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t.agents.skillOpen(skill.name)}
                >
                  <ExternalLinkIcon /> {t.agents.skillLink}
                </a>
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </section>
  )
}

function InstallCard({ configId }: { configId: number }) {
  const t = useT()
  const command = `npx @coreloom-uml/cli pull --api-url ${apiBaseUrl} --config ${configId}`
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.installTitle}</CardTitle>
        <CardDescription>{t.agents.installText}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <CodeViewer code={command} language="shell" wrap />
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.agents.installKeyText}{' '}
          <code className="rounded-sm bg-secondary px-1 font-mono text-[0.9em]">
            export CORELOOM_UML_API_KEY=clu_…
          </code>
        </p>
        <Button variant="outline" className="w-fit" asChild>
          <Link to="/settings">
            <KeyRoundIcon /> {t.agents.installKey}
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}
