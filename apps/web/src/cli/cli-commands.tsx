// The command lines an element of the app can be acted on with, ready to copy, with a link to the
// guide (`/cli`). The commands come from `src/lib/cli-commands.ts`, their words from `cli.commands`.
import { Link } from '@tanstack/react-router'
import { BookOpenIcon, TerminalIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { CopyInput } from '@/components/ui/input-group'
import type { CliCommand } from '@/lib/cli-commands'
import { useT } from '@/lib/locale'

/** One row per command: what it does, then the line to copy. */
export function CliCommandList({ commands }: { commands: CliCommand[] }) {
  const t = useT().cli.commands
  return (
    <ul className="m-0 flex list-none flex-col gap-4 p-0">
      {commands.map(({ key, command }) => (
        <li key={`${key} ${command}`} className="flex flex-col gap-1.5">
          <p className="m-0 text-sm">
            <span className="font-medium text-foreground">{t[key].title}</span>
            <span className="text-muted-foreground"> — {t[key].text}</span>
          </p>
          <CopyInput value={command} aria-label={t[key].title} />
        </li>
      ))}
    </ul>
  )
}

/** The card an element's page shows its commands in. */
export function CliCommandsCard({
  commands,
  description,
  className,
}: {
  commands: CliCommand[]
  description?: string
  className?: string
}) {
  const t = useT().cli
  return (
    <Card {...(className ? { className } : {})}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TerminalIcon className="size-4 text-muted-foreground" aria-hidden />
          {t.cardTitle}
        </CardTitle>
        <CardDescription>{description ?? t.cardText}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <CliCommandList commands={commands} />
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <Link to="/cli">
            <BookOpenIcon /> {t.guideLink}
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}
