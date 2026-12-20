// How to use the command line (`@coreloom-uml/cli`): connect a machine, set a repository up, keep
// it up to date, skills, code maps and CI, with the commands ready to copy for this instance.
import { createFileRoute } from '@tanstack/react-router'

import { CliCommandList } from '@/cli/cli-commands'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  CLI,
  type CliCommand,
  codeMapCommands,
  connectCommands,
  repositoryCommands,
  setUpCommands,
  skillCommands,
} from '@/lib/cli-commands'
import { apiBaseUrl } from '@/lib/client'
import { useT } from '@/lib/locale'
import { useRequirementVerdictsOn } from '@/lib/requirement-verdicts'

export const Route = createFileRoute('/_authed/cli/')({
  staticData: { crumb: (t) => t.cli.title },
  component: CliGuidePage,
})

function GuideSection({
  title,
  text,
  commands,
}: {
  title: string
  text: string
  commands: CliCommand[]
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{text}</CardDescription>
      </CardHeader>
      {commands.length > 0 && (
        <CardContent>
          <CliCommandList commands={commands} />
        </CardContent>
      )}
    </Card>
  )
}

function CliGuidePage() {
  const t = useT().cli
  const requirementVerdictsOn = useRequirementVerdictsOn()
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-col gap-2">
        <h1 className="m-0 text-2xl font-semibold text-foreground">{t.title}</h1>
        <p className="m-0 text-muted-foreground">{t.intro}</p>
      </header>
      <GuideSection
        title={t.connectTitle}
        text={t.connectText}
        commands={connectCommands(apiBaseUrl)}
      />
      <GuideSection title={t.setUpTitle} text={t.setUpText} commands={setUpCommands(apiBaseUrl)} />
      <GuideSection title={t.repoTitle} text={t.repoText} commands={repositoryCommands()} />
      <GuideSection
        title={t.skillsTitle}
        text={t.skillsText}
        commands={skillCommands(apiBaseUrl, '<id>')}
      />
      <GuideSection
        title={t.codeTitle}
        text={t.codeText}
        commands={codeMapCommands(apiBaseUrl, '<id>', { requirements: requirementVerdictsOn })}
      />
      <GuideSection
        title={t.ciTitle}
        text={t.ciText}
        commands={[{ key: 'check', command: `${CLI} check --api-url ${apiBaseUrl}` }]}
      />
      <Card>
        <CardHeader>
          <CardTitle>{t.exitTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {t.exitCodes.map(([code, meaning]) => (
              <div key={code} className="contents">
                <dt className="font-mono text-foreground">{code}</dt>
                <dd className="m-0 text-muted-foreground">{meaning}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  )
}
