// The admin's review of the tool catalog: every server the weekly read of the official MCP
// registry kept, where it stands (waiting for a review, attachable, unsupported, rejected,
// blocked), filtered by the API (`GET /admin/tools`). A tool's sheet shows what its latest version
// would start and lets the admin approve or reject it, and block the whole server.
import {
  type DataList,
  DataListEmpty,
  DataListPagination,
  DataListToolbar,
  useDataList,
} from '@/components/data-list'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  ADMIN_TOOLS_PAGE_SIZE,
  type AdminTool,
  type ToolState,
  useAdminTools,
} from '@/lib/agent-tools'
import { useT } from '@/lib/locale'
import { cn } from '@/lib/utils'
import type { Messages } from '@/messages'
import { adminToolsQuery, TOOL_STATES, type ToolsAdminSearch, toolTitle } from '@/tools/tools-query'

const STATE_BADGES: Record<ToolState, 'warning' | 'success' | 'secondary' | 'destructive'> = {
  pending: 'warning',
  attachable: 'success',
  unsupported: 'secondary',
  rejected: 'destructive',
  blocked: 'destructive',
}

export function ToolStateBadge({ state }: { state: ToolState }) {
  const t = useT().toolsAdmin
  return <Badge variant={STATE_BADGES[state]}>{t.states[state]}</Badge>
}

function StateSelect({
  value,
  onChange,
}: {
  value: ToolState | undefined
  onChange: (state: ToolState | undefined) => void
}) {
  const t = useT().toolsAdmin
  return (
    <Select
      value={value ?? 'all'}
      onValueChange={(next) => {
        onChange(TOOL_STATES.find((state) => state === next))
      }}
    >
      <SelectTrigger size="sm" aria-label={t.stateFilter} className="w-48">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t.allStates}</SelectItem>
        {TOOL_STATES.map((state) => (
          <SelectItem key={state} value={state}>
            {t.states[state]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function ToolRow({ tool, onOpen }: { tool: AdminTool; onOpen: (id: number) => void }) {
  const t = useT().toolsAdmin
  const kinds = useT().tools.kinds
  const kind = tool.latest?.tool?.kind
  return (
    <Item variant="outline" className="items-start" asChild>
      <button
        type="button"
        className="w-full cursor-pointer text-left hover:bg-accent/60"
        onClick={() => {
          onOpen(tool.id)
        }}
      >
        <ItemContent className="min-w-0">
          <ItemTitle className="flex-wrap">
            {toolTitle(tool)}
            <ToolStateBadge state={tool.state} />
            {kind && <Badge variant="outline">{kinds[kind]}</Badge>}
            {tool.registryStatus !== 'active' && (
              <Badge variant="secondary">{t.registryStatuses[tool.registryStatus]}</Badge>
            )}
          </ItemTitle>
          <span className="font-mono text-[12px] break-all text-muted-foreground">
            {tool.registryName} · {tool.latestVersion}
            {tool.approved && tool.approved.version !== tool.latestVersion
              ? ` · ${t.approvedVersion(tool.approved.version)}`
              : ''}
          </span>
          {tool.description && (
            <ItemDescription className="line-clamp-2">{tool.description}</ItemDescription>
          )}
        </ItemContent>
      </button>
    </Item>
  )
}

function ToolRows({
  list,
  loading,
  onOpen,
}: {
  list: DataList<AdminTool>
  loading: boolean
  onOpen: (id: number) => void
}) {
  if (list.matched === 0) return <DataListEmpty list={list} />
  return (
    <ItemGroup
      className={cn('gap-2 transition-opacity', loading && 'opacity-60')}
      aria-busy={loading}
    >
      {list.pageRows.map((tool) => (
        <ToolRow key={tool.id} tool={tool} onOpen={onOpen} />
      ))}
    </ItemGroup>
  )
}

export function ToolsAdminList({
  search,
  onSearchChange,
  onOpen,
}: {
  search: ToolsAdminSearch
  onSearchChange: (search: ToolsAdminSearch) => void
  onOpen: (id: number) => void
}) {
  const t: Messages['toolsAdmin'] = useT().toolsAdmin
  const query = adminToolsQuery(search)
  const tools = useAdminTools(query)
  const params = new URLSearchParams(
    Object.entries(search).filter((entry): entry is [string, string] => !!entry[1]),
  )
  const list = useDataList({
    rows: tools.data?.data ?? [],
    searchKeys: [],
    pageSize: ADMIN_TOOLS_PAGE_SIZE,
    searchParams: params,
    onSearchParamsChange: (next) => {
      onSearchChange(Object.fromEntries(next))
    },
    server: { total: tools.data?.meta.total ?? 0 },
  })

  if (tools.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription>{t.loadFailed}</AlertDescription>
      </Alert>
    )
  return (
    <section className="flex flex-col gap-4" aria-label={t.listLabel}>
      <DataListToolbar
        list={list}
        searchLabel={t.search}
        actions={
          <StateSelect
            value={query.state}
            onChange={(state) => {
              onSearchChange({ ...search, state, page: undefined })
            }}
          />
        }
      />
      {tools.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : (
        <ToolRows list={list} loading={tools.isPlaceholderData} onOpen={onOpen} />
      )}
      <DataListPagination list={list} />
    </section>
  )
}
