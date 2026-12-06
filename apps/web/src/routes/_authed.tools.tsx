// The admin's tool catalog: the servers of the official MCP registry that agent conventions may
// attach once a version is approved. Only the default account (`user.isAdmin`) gets here; the API
// refuses everyone else anyway. `?tool=<id>` opens a tool's sheet; the search, the state and the
// page are in the URL too.
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { RefreshCwIcon } from 'lucide-react'
import { z } from 'zod'

import { meQueryOptions } from '@/auth/auth-context'
import { PageHeader } from '@/components/app-shell'
import { Button } from '@/components/ui/button'
import { RelativeTime } from '@/components/ui/relative-time'
import { toast } from '@/components/ui/sonner'
import { errorStatus, useReadRegistry } from '@/lib/agent-tools'
import { useT } from '@/lib/locale'
import { jobLaunched } from '@/lib/queue-jobs'
import { ToolSheet } from '@/tools/tool-sheet'
import { ToolsAdminList } from '@/tools/tools-admin'
import { useAdminTool, useLastRead } from '@/tools/tools-query'

/** A URL parameter: kept as text (the router reads `2` as a number), dropped when malformed. */
const param = z.union([z.string(), z.number()]).transform(String).optional().catch(undefined)

const searchSchema = z.object({ q: param, state: param, page: param, tool: param })

type ToolsSearch = z.infer<typeof searchSchema>

export const Route = createFileRoute('/_authed/tools')({
  validateSearch: searchSchema,
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.query({ ...meQueryOptions, staleTime: 'static' })
    if (!user?.isAdmin) throw redirect({ to: '/projects', replace: true })
  },
  staticData: { crumb: (t) => t.nav.tools },
  component: ToolsPage,
})

function LastRead({ search }: { search: ToolsSearch }) {
  const t = useT().toolsAdmin
  const last = useLastRead(search)
  if (last === undefined) return null
  if (last === null) return <span>{t.neverRead}</span>
  return (
    <span>
      {last.complete ? t.lastRead : t.lastReadIncomplete} · <RelativeTime date={last.startedAt} />
    </span>
  )
}

function ReadNow() {
  const t = useT().toolsAdmin
  const read = useReadRegistry()
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={read.isPending}
      onClick={() => {
        read.mutate(undefined, {
          onSuccess: () => {
            jobLaunched()
            toast.success(t.readQueued)
          },
          onError: (error) =>
            errorStatus(error) === 409 ? toast.info(t.readRunning) : toast.error(t.readFailed),
        })
      }}
    >
      <RefreshCwIcon /> {t.readNow}
    </Button>
  )
}

function ToolsPage() {
  const t = useT()
  const navigate = useNavigate({ from: Route.fullPath })
  const search = Route.useSearch()
  const { tool: toolId, ...listSearch } = search
  const setSearch = (next: ToolsSearch) => void navigate({ search: next, replace: true })
  const tool = useAdminTool(listSearch, toolId === undefined ? undefined : Number(toolId))

  return (
    <>
      <PageHeader
        title={t.toolsAdmin.title}
        description={t.toolsAdmin.description}
        actions={
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted-foreground">
            <LastRead search={listSearch} />
            <ReadNow />
          </div>
        }
      />
      <ToolsAdminList
        search={listSearch}
        onSearchChange={(next) => {
          setSearch({ ...next, tool: toolId })
        }}
        onOpen={(id) => {
          setSearch({ ...search, tool: String(id) })
        }}
      />
      <ToolSheet
        tool={tool}
        onOpenChange={(open) => {
          if (!open) setSearch({ ...search, tool: undefined })
        }}
      />
    </>
  )
}
