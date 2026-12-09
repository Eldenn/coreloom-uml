// The ways to add rules to a configuration, in one menu: write one, have the owner's model propose
// some from the diagrams or a feedback, or read them from a file or the web.
import {
  ChevronDownIcon,
  FileInputIcon,
  PencilIcon,
  PlusIcon,
  WandSparklesIcon,
} from 'lucide-react'
import * as React from 'react'

import { AgentFileImport } from '@/agent-configs/agent-config-import'
import { RuleProposals } from '@/agent-configs/agent-config-proposals'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type AgentConfig, type RulePack } from '@/lib/agent-configs'
import { useStoredProvider } from '@/lib/llm-provider'
import { useT } from '@/lib/locale'

export function AddRuleMenu({
  configId,
  config,
  packs,
  full,
  onWrite,
}: {
  configId: number
  config: AgentConfig
  packs: RulePack[]
  /** The configuration holds as many rules of the owner's as it can. */
  full: boolean
  onWrite: () => void
}) {
  const t = useT()
  // Proposals and imports call the owner's model: offered once a provider is set.
  const provider = useStoredProvider()
  const [panel, setPanel] = React.useState<'proposals' | 'import' | null>(null)
  const closePanel = (open: boolean) => {
    if (!open) setPanel(null)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <PlusIcon /> {t.agents.add} <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={full} onSelect={onWrite}>
            <PencilIcon /> {t.agents.addRule}
          </DropdownMenuItem>
          {provider && (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setPanel('proposals')
                }}
              >
                <WandSparklesIcon /> {t.llm.propose}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setPanel('import')
                }}
              >
                <FileInputIcon /> {t.llm.importFile}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <RuleProposals
        configId={configId}
        config={config}
        open={panel === 'proposals'}
        onOpenChange={closePanel}
      />
      <AgentFileImport
        configId={configId}
        config={config}
        packs={packs}
        open={panel === 'import'}
        onOpenChange={closePanel}
      />
    </>
  )
}
