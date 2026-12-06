// One catalog tool, for the admin: what the registry says of it, what its latest version would
// start (the command or the address, the variables it reads), and the review. Only an approved
// version is ever attached, the newest one; a blocked server is attached by no one, and the
// conventions holding it keep it.
import { ExternalLinkIcon } from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CodeViewer } from '@/components/ui/code-viewer'
import { DescriptionList } from '@/components/ui/description-list'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RelativeTime } from '@/components/ui/relative-time'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { toast } from '@/components/ui/sonner'
import { toolLocation } from '@/lib/agent-tool-fields'
import {
  type AdminTool,
  errorStatus,
  toolErrorMessage,
  type ToolVersion,
  useBlockTool,
  useReviewToolVersion,
} from '@/lib/agent-tools'
import { useT } from '@/lib/locale'
import { ToolStateBadge } from '@/tools/tools-admin'
import { toolTitle } from '@/tools/tools-query'

const REVIEW_BADGES = { pending: 'warning', approved: 'success', rejected: 'destructive' } as const

/** The API's bound on a reason (`TOOL_REASON_MAX_LENGTH`). */
const REASON_MAX = 300

export function ToolSheet({
  tool,
  onOpenChange,
}: {
  tool: AdminTool | undefined
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={tool !== undefined} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        {tool && <ToolSheetBody tool={tool} />}
      </SheetContent>
    </Sheet>
  )
}

function ToolSheetBody({ tool }: { tool: AdminTool }) {
  const t = useT().toolsAdmin
  return (
    <>
      <SheetHeader className="border-b border-border">
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {toolTitle(tool)} <ToolStateBadge state={tool.state} />
        </SheetTitle>
        <SheetDescription className="font-mono text-[12px] break-all">
          {tool.registryName}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-6 p-4">
        {tool.description && <p className="m-0 text-sm text-fg-secondary">{tool.description}</p>}
        <DescriptionList
          layout="grid"
          columns={2}
          items={[
            { term: t.registryStatus, value: t.registryStatuses[tool.registryStatus] },
            { term: t.updated, value: <RelativeTime date={tool.registryUpdatedAt} /> },
            { term: t.latest, value: tool.latestVersion },
            { term: t.approved, value: tool.approved?.version ?? t.none },
          ]}
        />
        <Links tool={tool} />
        {tool.latest ? (
          <VersionSection tool={tool} version={tool.latest} />
        ) : (
          <p className="m-0 text-sm text-muted-foreground">{t.noVersion}</p>
        )}
        {tool.approved && tool.approved.id !== tool.latest?.id && (
          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-medium text-foreground">
              {t.approvedTitle(tool.approved.version)}
            </h3>
            <p className="m-0 text-[13px] text-muted-foreground">{t.approvedStill}</p>
          </section>
        )}
        <BlockSection tool={tool} />
      </div>
    </>
  )
}

function Links({ tool }: { tool: AdminTool }) {
  const t = useT().toolsAdmin
  const links = [
    { href: tool.websiteUrl, label: t.website },
    { href: tool.repositoryUrl, label: t.repository },
  ].filter((link): link is { href: string; label: string } => !!link.href)
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <Button key={link.label} variant="outline" size="sm" asChild>
          <a href={link.href} target="_blank" rel="noreferrer noopener">
            <ExternalLinkIcon /> {link.label}
          </a>
        </Button>
      ))}
    </div>
  )
}

/** What the version starts and reads, its review, and approve or reject. */
function VersionSection({ tool, version }: { tool: AdminTool; version: ToolVersion }) {
  const t = useT().toolsAdmin
  const kinds = useT().tools.kinds
  const definition = version.tool
  return (
    <section className="flex flex-col gap-3">
      <h3 className="m-0 flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
        {t.versionTitle(version.version)}
        <Badge variant={REVIEW_BADGES[version.status]}>{t.reviewStatuses[version.status]}</Badge>
      </h3>
      {version.reviewedAt && (
        <p className="m-0 text-[13px] text-muted-foreground">
          {t.reviewedAt} <RelativeTime date={version.reviewedAt} />
          {version.reviewReason ? ` · ${version.reviewReason}` : ''}
        </p>
      )}
      {definition ? (
        <>
          <DescriptionList
            items={[
              { term: t.kind, value: kinds[definition.kind] },
              {
                term: definition.kind === 'mcp-stdio' ? t.starts : t.address,
                value: (
                  <code className="font-mono text-[12.5px] break-all">
                    {toolLocation(definition) ?? '—'}
                  </code>
                ),
              },
              {
                term: t.variables,
                value:
                  definition.env.length > 0
                    ? definition.env
                        .map((variable) =>
                          variable.required ? variable.name : `${variable.name}?`,
                        )
                        .join(', ')
                    : t.none,
              },
            ]}
          />
          <CodeViewer
            title={t.definition}
            code={JSON.stringify(definition, null, 2)}
            language="json"
            wrap
            maxHeight="20rem"
          />
        </>
      ) : (
        <Alert variant="warning">
          <AlertDescription>
            <strong className="font-medium">{t.unsupported}</strong> {version.problem ?? ''}
          </AlertDescription>
        </Alert>
      )}
      {definition && <ReviewForm tool={tool} version={version} />}
    </section>
  )
}

function ReviewForm({ tool, version }: { tool: AdminTool; version: ToolVersion }) {
  const t = useT().toolsAdmin
  const review = useReviewToolVersion()
  const [reason, setReason] = React.useState('')
  const id = React.useId()
  const send = (status: 'approved' | 'rejected') => {
    review.mutate(
      { versionId: version.id, status, reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          setReason('')
          toast.success(
            status === 'approved'
              ? t.approvedDone(toolTitle(tool), version.version)
              : t.rejectedDone(toolTitle(tool), version.version),
          )
        },
        onError: (error) =>
          toast.error(
            errorStatus(error) === 409 ? t.unsupported : toolErrorMessage(error, t.reviewFailed),
          ),
      },
    )
  }
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-4">
      <p className="m-0 text-[13px] text-muted-foreground">{t.reviewHelp}</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{t.reason}</Label>
        <Input
          id={id}
          value={reason}
          maxLength={REASON_MAX}
          onChange={(event) => {
            setReason(event.target.value)
          }}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={review.isPending || version.status === 'approved'}
          onClick={() => {
            send('approved')
          }}
        >
          {t.approve}
        </Button>
        <Button
          variant="outline"
          disabled={review.isPending || version.status === 'rejected'}
          onClick={() => {
            send('rejected')
          }}
        >
          {t.reject}
        </Button>
      </div>
    </div>
  )
}

/** Keeps the server from being attached, with why, or allows it again. */
function BlockSection({ tool }: { tool: AdminTool }) {
  const t = useT().toolsAdmin
  const block = useBlockTool()
  const [reason, setReason] = React.useState('')
  const id = React.useId()
  return (
    <section className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4">
      <div className="flex flex-col gap-1">
        <h3 className="m-0 text-sm font-medium text-foreground">{t.blockTitle}</h3>
        <p className="m-0 text-sm text-muted-foreground">
          {tool.blocked ? t.blockedBecause(tool.blockedReason ?? t.noReason) : t.blockHelp}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {!tool.blocked && (
          <div className="flex min-w-48 flex-1 flex-col gap-1.5">
            <Label htmlFor={id}>{t.reason}</Label>
            <Input
              id={id}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(event) => {
                setReason(event.target.value)
              }}
            />
          </div>
        )}
        <Button
          variant={tool.blocked ? 'outline' : 'destructive'}
          disabled={block.isPending}
          onClick={() => {
            block.mutate(
              { toolId: tool.id, blocked: !tool.blocked, reason: reason.trim() || undefined },
              {
                onSuccess: () => {
                  setReason('')
                  toast.success(tool.blocked ? t.unblocked : t.blocked)
                },
                onError: () => toast.error(t.blockFailed),
              },
            )
          }}
        >
          {tool.blocked ? t.unblock : t.block}
        </Button>
      </div>
    </section>
  )
}
