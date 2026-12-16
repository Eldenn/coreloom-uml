// The workflow templates: the account's own and the ready-made ones (behind `agent-workflows`).
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { WorkflowTemplates } from '@/agent-configs/workflow-templates'
import { PageHeader } from '@/components/app-shell'
import { useT } from '@/lib/locale'

export const Route = createFileRoute('/_authed/agent-configs/templates')({
  // `template=<id>` opens one of the account's templates in its editor.
  validateSearch: z.object({
    template: z.coerce.number().int().positive().optional().catch(undefined),
  }),
  staticData: {
    crumb: (t) => [
      { label: t.nav.agentConfigs, href: '/agent-configs' },
      { label: t.workflows.manage, href: '/agent-configs/templates' },
    ],
  },
  component: WorkflowTemplatesPage,
})

function WorkflowTemplatesPage() {
  const t = useT()
  const navigate = useNavigate({ from: Route.fullPath })
  const { template } = Route.useSearch()
  return (
    <>
      <PageHeader title={t.workflows.manage} description={t.workflows.manageHint} />
      <WorkflowTemplates
        templateId={template}
        onOpen={(id) => void navigate({ search: { template: id } })}
        onBack={() => void navigate({ search: {} })}
      />
    </>
  )
}
