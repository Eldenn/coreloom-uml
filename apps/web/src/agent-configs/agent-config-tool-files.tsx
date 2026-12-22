// In a generation: the tools it was rendered with, as it froze them, and the files that declare
// or describe each one. Opening a file shows it in the generation's file viewer above. No value
// is ever in a file: the servers that need one start through `coreloom-uml mcp run`.
import { Link } from '@tanstack/react-router'
import { FileIcon, KeyRoundIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item'
import type { AgentGeneration } from '@/lib/agent-configs'
import { isMcpTool, toolFiles, toolLocation } from '@/lib/agent-tool-fields'
import { useT } from '@/lib/locale'

export function GenerationToolsCard({
  generation,
  onShowFile,
}: {
  generation: AgentGeneration
  onShowFile: (path: string) => void
}) {
  const t = useT().tools
  if (generation.tools.length === 0) return null
  const needsValues = generation.tools.some(
    (tool) => isMcpTool(tool) && (tool.env.length > 0 || tool.source === 'builtin'),
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle id="generation-tools-title">{t.generationTitle}</CardTitle>
        <CardDescription>{t.generationHint}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ItemGroup aria-labelledby="generation-tools-title" className="gap-2">
          {generation.tools.map((tool) => {
            const paths = toolFiles(tool, generation.files)
            const location = toolLocation(tool)
            return (
              <Item key={tool.slug} variant="outline" size="sm" className="items-start">
                <ItemContent className="min-w-0 gap-1.5">
                  <ItemTitle className="flex flex-wrap items-center gap-2">
                    {tool.name}
                    <code className="font-mono text-[12px] font-normal text-muted-foreground">
                      {tool.slug}
                    </code>
                    <Badge variant="outline">{t.kinds[tool.kind]}</Badge>
                  </ItemTitle>
                  {tool.kind !== 'cli' && (
                    <ItemDescription className="font-mono text-[12px] break-all">
                      {location ?? t.builtinLocation}
                    </ItemDescription>
                  )}
                  {tool.env.length > 0 && (
                    <p className="m-0 text-[12.5px] text-muted-foreground">
                      {t.generationVariables(tool.env.map((variable) => variable.name).join(', '))}
                    </p>
                  )}
                  {paths.length > 0 ? (
                    <ul
                      className="m-0 flex list-none flex-wrap gap-1.5 p-0"
                      aria-label={t.filesOf(tool.name)}
                    >
                      {paths.map((path) => (
                        <li key={path}>
                          <Button
                            variant="outline"
                            size="sm"
                            className="font-mono text-[12px]"
                            aria-label={t.showFile(path)}
                            onClick={() => {
                              onShowFile(path)
                            }}
                          >
                            <FileIcon /> {path}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="m-0 text-[12.5px] text-muted-foreground">{t.noFiles}</p>
                  )}
                </ItemContent>
              </Item>
            )
          })}
        </ItemGroup>
        {needsValues && (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-[13px] text-muted-foreground">
              {t.runHint}{' '}
              <code className="rounded-sm bg-secondary px-1 font-mono text-[0.9em]">
                coreloom-uml config set-key
              </code>
            </p>
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings">
                <KeyRoundIcon /> {t.secretsKey}
              </Link>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
