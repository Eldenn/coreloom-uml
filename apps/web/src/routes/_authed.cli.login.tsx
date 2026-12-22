// Where `coreloom-uml login` sends the owner: the code the terminal shows, to check, then approve
// or deny. Approving gives the CLI a new API key of this account (read, and write when ticked), or
// for `login --github` one that only gets GitHub tokens (`GithubLoginCard`).
import { createFileRoute, Link } from '@tanstack/react-router'
import * as React from 'react'
import { z } from 'zod'

import { GithubLoginCard } from '@/cli/github-login-card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useAnswerCliLogin, useCliLogin } from '@/lib/cli-login'
import { getErrorMessage } from '@/lib/client'
import { useT } from '@/lib/locale'

export const Route = createFileRoute('/_authed/cli/login')({
  validateSearch: z.object({
    code: z
      .string()
      .transform((value) => value.trim().toUpperCase())
      .optional()
      .catch(undefined),
  }),
  staticData: { crumb: (t) => t.cliLogin.title },
  component: CliLoginPage,
})

function CliLoginPage() {
  const t = useT().cliLogin
  const { code } = Route.useSearch()
  const login = useCliLogin(code)
  const answer = useAnswerCliLogin(code ?? '')
  const [write, setWrite] = React.useState(false)
  const writeId = React.useId()

  if (answer.isSuccess) {
    const approved = answer.data.status === 'approved'
    return (
      <Alert className="max-w-xl">
        <AlertTitle>{approved ? t.approved : t.denied}</AlertTitle>
        <AlertDescription>{approved ? t.approvedText : t.deniedText}</AlertDescription>
      </Alert>
    )
  }
  if (login.isPending && code) {
    return (
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner /> {t.loading}
      </p>
    )
  }
  if (!code || login.error || login.data?.status !== 'pending') {
    return (
      <div className="flex max-w-xl flex-col gap-4">
        <Alert variant="destructive">
          <AlertTitle>{t.unknown}</AlertTitle>
          <AlertDescription>{t.unknownText}</AlertDescription>
        </Alert>
        <Button variant="outline" className="w-fit" asChild>
          <Link to="/projects">{t.back}</Link>
        </Button>
      </div>
    )
  }

  if (login.data.github) {
    return (
      <GithubLoginCard login={login.data} project={login.data.github.project} answer={answer} />
    )
  }

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>{t.title}</CardTitle>
        <CardDescription>{t.description(login.data.client)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <p className="m-0 text-sm text-muted-foreground">{t.codeLabel}</p>
          <p className="m-0 font-mono text-3xl tracking-widest">{login.data.userCode}</p>
        </div>
        <p className="m-0 text-sm">{t.check}</p>
        <div className="flex items-start gap-3">
          <Switch id={writeId} checked={write} onCheckedChange={setWrite} />
          <div className="flex flex-col gap-1">
            <Label htmlFor={writeId}>{t.write}</Label>
            <p className="m-0 text-sm text-muted-foreground">{t.writeHint}</p>
          </div>
        </div>
        {answer.error && (
          <p role="alert" className="m-0 text-sm text-destructive">
            {getErrorMessage(answer.error, t.answerFailed)}
          </p>
        )}
      </CardContent>
      <CardFooter className="flex gap-2">
        <Button
          disabled={answer.isPending}
          onClick={() => answer.mutate({ approved: true, write })}
        >
          {t.approve}
        </Button>
        <Button
          variant="outline"
          disabled={answer.isPending}
          onClick={() => answer.mutate({ approved: false })}
        >
          {t.deny}
        </Button>
      </CardFooter>
    </Card>
  )
}
