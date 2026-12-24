// One project: its architectures as cards, its agent conventions in a second tab, its code (maps
// of the repository, matched against the diagrams; the graph of the newest map instead when
// `code-graph` is on too) in a third when `code-maps` is on, its
// requirements and decisions in another when `design-records` is on, its architecture model in
// another when `architecture-model` is on (with the count of proposed changes waiting for review
// when `architecture-agents` is on too), its settings (webhooks) when `architecture-agents` is
// on, and the project's own actions (rename, delete).
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router'
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { type AgentConfigView } from '@/agent-configs/agent-config-tab'
import { AGENT_CONFIG_SECTIONS } from '@/agent-configs/catalog'
import { ProjectAgentConfig } from '@/agent-configs/project-agent-config'
import { ArchitectureList, CreateArchitectureDialog } from '@/architectures/architecture-list'
import { CodeGraphTab, type SpecUrlState } from '@/code-graph/code-graph-tab'
import { CodeTab } from '@/code-maps/code-tab'
import { ConformanceBadge } from '@/code-maps/conformance-badge'
import { PageHeader } from '@/components/app-shell'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DesignTab } from '@/design/design-tab'
import { impactFor } from '@/lib/agent-config-projects'
import { useAgentConfig, useAgentConfigs } from '@/lib/agent-configs'
import { useArchitectures } from '@/lib/architectures'
import {
  CODE_VIEWS,
  type CodeConformance,
  type CodeTabState,
  useCodeConformance,
} from '@/lib/code-maps'
import { projectCrumbs } from '@/lib/crumbs'
import { type DesignSearch, designSearchSchema } from '@/lib/design-views'
import { useFeature } from '@/lib/feature-flags'
import { useT } from '@/lib/locale'
import { isProjectTab, PROJECT_TABS, visibleTab } from '@/lib/project-tabs'
import { type Project, projectQueryOptions, useProject } from '@/lib/projects'
import { ModelTab } from '@/model/model-tab'
import { ProposalsCounter } from '@/model/proposals-review'
import { DeleteProjectDialog, EditProjectDialog } from '@/projects/project-dialogs'
import { WebhooksSection } from '@/webhooks/webhooks-section'

export const Route = createFileRoute('/_authed/projects/$projectId')({
  params: {
    parse: ({ projectId }) => ({ projectId: z.coerce.number().int().positive().parse(projectId) }),
    stringify: ({ projectId }) => ({ projectId: String(projectId) }),
  },
  // `?new=true` opens the "New architecture" dialog; `?tab=agents` shows the agent conventions,
  // with `step=rules` for the catalog of ready-made rules (and `pack=<id>`, `group=<slot>`) and
  // `generation=<id>` for generated files, `workflow=<id>` for a workflow and `section=<id>` for a section of the summary;
  // `?tab=code` shows the code maps, with `view`, `map=<id>`, `diagram=<id>` and `review=<id>`
  // (the code graph instead with `code-graph`, with `requirement=<id>` for a requirement shown on
  // it and `pick=true` to link a node to it by choosing it in the graph);
  // `?tab=design` shows the requirements and decisions, with `list=<view>`, the open `item=<id>` and
  // the view's search and filters (`designSearchSchema`); `?tab=model` the architecture model, with
  // `element=<id>` for an element's sheet; `?tab=settings` the project's settings.
  validateSearch: z.object({
    new: z.boolean().optional().catch(undefined),
    tab: z.enum(PROJECT_TABS).optional().catch(undefined),
    step: z.enum(['rules']).optional().catch(undefined),
    pack: z.string().optional().catch(undefined),
    group: z.string().optional().catch(undefined),
    generation: z.coerce.number().int().positive().optional().catch(undefined),
    workflow: z.coerce.number().int().positive().optional().catch(undefined),
    section: z.enum(AGENT_CONFIG_SECTIONS).optional().catch(undefined),
    view: z.enum(CODE_VIEWS).optional().catch(undefined),
    map: z.coerce.number().int().positive().optional().catch(undefined),
    diagram: z.coerce.number().int().positive().optional().catch(undefined),
    review: z.coerce.number().int().positive().optional().catch(undefined),
    element: z.coerce.number().int().positive().optional().catch(undefined),
    requirement: z.coerce.number().int().positive().optional().catch(undefined),
    pick: z.boolean().optional().catch(undefined),
    ...designSearchSchema.shape,
  }),
  // The project's name, for the breadcrumbs; the page shows its own error if it can't load.
  loader: ({ context: { queryClient }, params: { projectId } }) =>
    queryClient.query({ ...projectQueryOptions(projectId), staleTime: 'static' }).catch(() => null),
  staticData: { crumb: (t, project) => projectCrumbs(t, project as Project | null) },
  component: ProjectPage,
})

function ProjectPage() {
  const t = useT()
  const { projectId } = Route.useParams()
  const project = useProject(projectId)

  if (project.isPending) return <Skeleton className="h-36 w-full" />
  // With data, a failed refetch keeps the screen: an editor open on it would lose its changes.
  if (project.isLoadingError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.projects.notFound}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void project.refetch()}>
            {t.projects.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  return <ProjectView project={project.data} />
}

function ProjectView({ project }: { project: Project }) {
  const t = useT()
  const router = useRouter()
  const navigate = useNavigate({ from: Route.fullPath })
  const {
    new: creating = false,
    tab: requestedTab = 'architectures',
    step,
    pack,
    group,
    generation,
    workflow,
    section,
    view,
    map,
    diagram,
    review,
    requirement,
    pick,
  } = Route.useSearch()
  const codeMaps = useFeature('code-maps')
  const designRecords = useFeature('design-records')
  const architectureModel = useFeature('architecture-model')
  // The Settings tab (webhooks) comes with the architecture agents.
  const architectureAgents = useFeature('architecture-agents')
  // While its flag is off (or still loading), a tab falls back to the architectures.
  const tab = visibleTab(requestedTab, {
    codeMaps,
    designRecords,
    architectureModel,
    architectureAgents,
  })
  const architectureSearch = useArchitectureSearch()
  const [editing, setEditing] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  // The same read as the Code tab's badge: one request for both.
  const conformance = useProjectConformance(project, codeMaps)
  const setCreating = (open: boolean) =>
    void navigate({ search: open ? { new: true } : {}, replace: true })
  const setTab = (next: string) =>
    void navigate({
      search: isProjectTab(next) && next !== 'architectures' ? { tab: next } : {},
      replace: true,
    })
  const setCodeState = (state: CodeTabState | SpecUrlState) =>
    void navigate({ search: { tab: 'code', ...state }, replace: true })
  const setAgentView = (view: AgentConfigView) =>
    void navigate({ search: { tab: 'agents', ...view } })

  return (
    <>
      <PageHeader
        title={project.name}
        description={project.description ?? t.architectures.description}
        actions={
          <ProjectActions
            onEdit={() => {
              setEditing(true)
            }}
            onDelete={() => {
              setDeleting(true)
            }}
            onCreate={() => {
              setCreating(true)
            }}
          />
        }
      />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="architectures">{t.agents.tabArchitectures}</TabsTrigger>
          <TabsTrigger value="agents">
            {t.agents.tab}
            <AgentConfigBadge project={project} />
          </TabsTrigger>
          {codeMaps && (
            <TabsTrigger value="code">
              {t.code.tab}
              <CodeBadge project={project} />
            </TabsTrigger>
          )}
          {designRecords && <TabsTrigger value="design">{t.design.tab}</TabsTrigger>}
          {architectureModel && (
            <TabsTrigger value="model">
              {t.model.tab}
              <ProposalsCounter projectId={project.id} />
            </TabsTrigger>
          )}
          {architectureAgents && (
            <TabsTrigger value="settings">{t.projectSettings.tab}</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="architectures" className="flex flex-col gap-4">
          <ProjectArchitectures
            projectId={project.id}
            search={architectureSearch.search}
            onSearchChange={architectureSearch.setSearch}
            query={architectureSearch.query}
            conformance={conformance}
            onCreate={() => {
              setCreating(true)
            }}
          />
        </TabsContent>
        <TabsContent value="agents">
          <ProjectAgentConfig
            project={project}
            view={{ step, pack, group, generation, workflow, section }}
            onViewChange={setAgentView}
          />
        </TabsContent>
        {codeMaps && (
          <TabsContent value="code">
            <ProjectCode
              projectId={project.id}
              state={{ view, map, diagram, review }}
              onStateChange={setCodeState}
              spec={{ requirement, pick }}
              onSpecChange={setCodeState}
            />
          </TabsContent>
        )}
        {designRecords && (
          <TabsContent value="design">
            <ProjectDesign projectId={project.id} />
          </TabsContent>
        )}
        {architectureModel && (
          <TabsContent value="model">
            <ModelTab projectId={project.id} />
          </TabsContent>
        )}
        {architectureAgents && (
          <TabsContent value="settings" className="flex flex-col gap-4">
            <WebhooksSection projectId={project.id} />
          </TabsContent>
        )}
      </Tabs>
      <CreateArchitectureDialog projectId={project.id} open={creating} onOpenChange={setCreating} />
      <EditProjectDialog
        project={project}
        open={editing}
        onOpenChange={setEditing}
        // The breadcrumbs read the name through the route loader.
        onSaved={() => void router.invalidate()}
      />
      <DeleteProjectDialog
        project={project}
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={() => void navigate({ to: '/projects', replace: true })}
      />
    </>
  )
}

/**
 * The architectures' search: what is typed, and the query read 250 ms after the last key. Kept by
 * `ProjectView`, above the tabs, since Radix unmounts the tab not shown.
 */
function useArchitectureSearch() {
  const [search, setSearch] = React.useState('')
  const [query, setQuery] = React.useState('')
  React.useEffect(() => {
    const id = setTimeout(() => {
      setQuery(search.trim())
    }, 250)
    return () => {
      clearTimeout(id)
    }
  }, [search])
  return { search, setSearch, query }
}

/** The architectures tab: a search, then the project's architectures as cards. */
function ProjectArchitectures({
  projectId,
  search,
  onSearchChange,
  query,
  conformance,
  onCreate,
}: {
  projectId: number
  search: string
  onSearchChange: (search: string) => void
  query: string
  conformance: CodeConformance | undefined
  onCreate: () => void
}) {
  const t = useT()
  const architectures = useArchitectures(projectId, query)
  return (
    <>
      <Input
        type="search"
        className="sm:w-72"
        value={search}
        onChange={(e) => {
          onSearchChange(e.target.value)
        }}
        placeholder={t.architectures.search}
        aria-label={t.architectures.search}
      />
      <ArchitectureList
        query={architectures}
        searching={query !== ''}
        emptyDescription={t.architectures.emptyDescription}
        conformance={conformance}
        onCreate={onCreate}
      />
    </>
  )
}

/** The page's buttons: rename, delete and, as its one main action, a new architecture. */
function ProjectActions({
  onEdit,
  onDelete,
  onCreate,
}: {
  onEdit: () => void
  onDelete: () => void
  onCreate: () => void
}) {
  const t = useT()
  return (
    <>
      <Button variant="outline" onClick={onEdit}>
        <PencilIcon /> {t.projects.rename}
      </Button>
      <Button variant="outline" onClick={onDelete}>
        <Trash2Icon /> {t.projects.delete}
      </Button>
      <Button onClick={onCreate}>
        <PlusIcon /> {t.architectures.new}
      </Button>
    </>
  )
}

/**
 * What the newest ready map finds against the diagrams, for the architectures' cards; nothing
 * while the project has no map, and nothing while `code-graph` is on, which takes the matching of
 * diagrams with the code out of the interface (its code stays until the API's removal).
 */
function useProjectConformance(project: Project, codeMaps: boolean): CodeConformance | undefined {
  const codeGraph = useFeature('code-graph')
  const conformance = useCodeConformance(
    project.id,
    undefined,
    codeMaps && !codeGraph && project.codeMapCount > 0,
  )
  return codeGraph ? undefined : conformance.data
}

/** The Code tab: the graph of the newest map with `code-graph`, the maps and their views without. */
function ProjectCode({
  projectId,
  state,
  onStateChange,
  spec,
  onSpecChange,
}: {
  projectId: number
  state: CodeTabState
  onStateChange: (state: CodeTabState) => void
  spec: SpecUrlState
  onSpecChange: (state: SpecUrlState) => void
}) {
  const codeGraph = useFeature('code-graph')
  if (codeGraph)
    return <CodeGraphTab projectId={projectId} spec={spec} onSpecChange={onSpecChange} />
  return <CodeTab projectId={projectId} state={state} onStateChange={onStateChange} />
}

/** The Design tab, bound to its part of the address. */
function ProjectDesign({ projectId }: { projectId: number }) {
  const router = useRouter()
  const navigate = useNavigate({ from: Route.fullPath })
  const search = Route.useSearch()
  /** Whether the address still shows the item it did when this was rendered. */
  const itemStillOpen = () => {
    const { pathname, search: now } = router.latestLocation
    const { item, list } = designSearchSchema.parse(now)
    return (
      pathname === router.buildLocation({ to: Route.fullPath, params: { projectId } }).pathname &&
      item === search.item &&
      list === search.list
    )
  }
  const setSearch = (change: Partial<DesignSearch>) => {
    const closing = 'item' in change && change.item === undefined
    // An item also closes once a request on it ends: by then the owner may have closed it, opened
    // another or left the page.
    if (closing && !itemStillOpen()) return
    void navigate({
      search: (previous) => ({ ...previous, ...change }),
      // A view or an item opened is a step to go back from; anything else replaces the last one.
      replace: change.list === undefined && change.item === undefined,
      resetScroll: false,
    })
  }
  return <DesignTab projectId={projectId} search={search} onSearch={setSearch} />
}

/** "Needs regenerating" next to the tab's name, in words, when the latest files are stale. */
/** What the newest ready map finds against the diagrams; nothing while the project has no map. */
function CodeBadge({ project }: { project: Project }) {
  const conformance = useProjectConformance(project, true)
  return <ConformanceBadge counts={conformance?.counts} />
}

function AgentConfigBadge({ project }: { project: Project }) {
  const configs = useAgentConfigs({ projectId: project.id })
  const config = configs.data?.data.at(0)
  if (project.agentConfigCount === 0 || !config) return null
  return <StaleBadge configId={config.id} projectId={project.id} />
}

function StaleBadge({ configId, projectId }: { configId: number; projectId: number }) {
  const t = useT()
  const config = useAgentConfig(configId)
  if (!impactFor(config.data?.impacts ?? [], projectId)?.impact?.stale) return null
  return <Badge variant="warning">{t.agents.stale}</Badge>
}
