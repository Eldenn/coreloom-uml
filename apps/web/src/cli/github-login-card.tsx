// The page of `coreloom-uml login --github`: what an agent will be able to do in the owner's name,
// on which project and repository, and the identity its commits carry. Such a page can be opened by
// a link a stranger sent, so it says plainly what is given, and denying is always possible.
import { Link } from '@tanstack/react-router'
import { z } from 'zod'

import { useAuth } from '@/auth/auth-context'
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
import { useAppForm } from '@/components/ui/form'
import { Spinner } from '@/components/ui/spinner'
import type { CliLogin, useAnswerCliLogin } from '@/lib/cli-login'
import { getErrorMessage, TuyauError } from '@/lib/client'
import {
  GITHUB_AGENTS_SECTION,
  type GithubAgentRepository,
  useGithubAgentRepositories,
} from '@/lib/github'
import { useT } from '@/lib/locale'

type GithubLogin = NonNullable<CliLogin['github']>
type Answer = ReturnType<typeof useAnswerCliLogin>

/** One line without control characters, as the API asks. */
const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u
const GIT_NAME_MAX_LENGTH = 255
const GIT_EMAIL_MAX_LENGTH = 254

export function GithubLoginCard({
  login,
  project,
  answer,
}: {
  login: CliLogin
  project: GithubLogin['project']
  answer: Answer
}) {
  const t = useT().cliLogin
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>{t.github.title}</CardTitle>
        <CardDescription>{t.github.description(login.client)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <p className="m-0 text-sm text-muted-foreground">{t.codeLabel}</p>
          <p className="m-0 font-mono text-3xl tracking-widest">{login.userCode}</p>
        </div>
        <p className="m-0 text-sm">{t.check}</p>
        <Alert variant="warning" role="note">
          <AlertTitle>{t.github.warningTitle}</AlertTitle>
          <AlertDescription>{t.github.warning}</AlertDescription>
        </Alert>
        {project ? (
          <>
            <div>
              <p className="m-0 text-sm text-muted-foreground">{t.github.project}</p>
              <p className="m-0 font-medium">{project.name}</p>
            </div>
            <div className="text-sm">
              <p className="m-0">{t.github.allows}</p>
              <ul className="my-2 list-disc pl-5">
                {t.github.rights.map((right) => (
                  <li key={right}>{right}</li>
                ))}
              </ul>
              <p className="m-0 text-muted-foreground">{t.github.lasts}</p>
            </div>
            <Repositories answer={answer} />
          </>
        ) : (
          <Alert variant="destructive">
            <AlertTitle>{t.github.notYours}</AlertTitle>
            <AlertDescription>{t.github.notYoursText}</AlertDescription>
          </Alert>
        )}
        {answer.error && (
          <p role="alert" className="m-0 text-sm text-destructive">
            {getErrorMessage(answer.error, t.answerFailed)}
          </p>
        )}
      </CardContent>
      {!project && (
        <CardFooter>
          <DenyButton answer={answer} />
        </CardFooter>
      )}
    </Card>
  )
}

/** The repositories the owner's connection reaches, or what keeps it from listing any. */
function Repositories({ answer }: { answer: Answer }) {
  const t = useT().cliLogin
  const repositories = useGithubAgentRepositories()

  if (repositories.data && repositories.data.length > 0) {
    return <ApproveForm repositories={repositories.data} answer={answer} />
  }
  return (
    <>
      {repositories.isPending ? (
        <p role="status" className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> {t.github.loading}
        </p>
      ) : (
        <NoRepositories
          error={repositories.error}
          retrying={repositories.isFetching}
          onRetry={() => void repositories.refetch()}
        />
      )}
      <DenyButton answer={answer} />
    </>
  )
}

function NoRepositories({
  error,
  retrying,
  onRetry,
}: {
  /** Null when GitHub answered an empty list. */
  error: Error | null
  retrying: boolean
  onRetry: () => void
}) {
  const t = useT().cliLogin.github
  const notConnected = error instanceof TuyauError && error.status === 409
  if (error && !notConnected) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.loadFailed}</AlertTitle>
        <AlertDescription>
          {getErrorMessage(error, t.loadFailed)}
          <Button variant="outline" size="sm" disabled={retrying} onClick={onRetry}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <Alert>
      <AlertTitle>{notConnected ? t.notConnected : t.noRepository}</AlertTitle>
      <AlertDescription>
        {notConnected ? t.notConnectedText : t.noRepositoryText}
        <Button variant="outline" size="sm" asChild>
          <Link to="/settings" hash={GITHUB_AGENTS_SECTION}>
            {t.openSettings}
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  )
}

function ApproveForm({
  repositories,
  answer,
}: {
  repositories: GithubAgentRepository[]
  answer: Answer
}) {
  const t = useT()
  const { user } = useAuth()
  const form = useAppForm({
    defaultValues: {
      repositoryId: '',
      gitName: user?.fullName ?? '',
      gitEmail: user?.email ?? '',
    },
    validators: {
      onSubmit: z.object({
        repositoryId: z.string().min(1, t.cliLogin.github.repositoryRequired),
        gitName: z
          .string()
          .trim()
          .min(1, t.cliLogin.github.nameRequired)
          .max(GIT_NAME_MAX_LENGTH, t.cliLogin.github.tooLong(GIT_NAME_MAX_LENGTH))
          .regex(ONE_LINE, t.cliLogin.github.nameRequired),
        gitEmail: z
          .string()
          .trim()
          .max(GIT_EMAIL_MAX_LENGTH, t.cliLogin.github.tooLong(GIT_EMAIL_MAX_LENGTH))
          .pipe(z.email(t.settings.emailInvalid)),
      }),
    },
    onSubmit: ({ value }) => {
      // Its failure is shown by the card, from `answer.error`.
      answer.mutate({
        approved: true,
        github: {
          repositoryId: Number(value.repositoryId),
          gitName: value.gitName.trim(),
          gitEmail: value.gitEmail.trim(),
        },
      })
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppField name="repositoryId">
        {(field) => (
          <field.SelectField
            label={t.cliLogin.github.repository}
            description={t.cliLogin.github.repositoryHint}
            placeholder={t.cliLogin.github.repositoryPlaceholder}
            options={repositories.map(({ id, owner, name: repository }) => ({
              value: String(id),
              label: `${owner}/${repository}`,
            }))}
          />
        )}
      </form.AppField>
      <form.AppField name="gitName">
        {(field) => <field.TextField label={t.cliLogin.github.gitName} autoComplete="name" />}
      </form.AppField>
      <form.AppField name="gitEmail">
        {(field) => (
          <field.TextField
            label={t.cliLogin.github.gitEmail}
            description={t.cliLogin.github.gitEmailHint}
            type="email"
            autoComplete="email"
          />
        )}
      </form.AppField>
      <div className="flex gap-2">
        <form.AppForm>
          <form.SubmitButton pending={answer.isPending}>{t.cliLogin.approve}</form.SubmitButton>
        </form.AppForm>
        <DenyButton answer={answer} />
      </div>
    </form>
  )
}

function DenyButton({ answer }: { answer: Answer }) {
  const t = useT().cliLogin
  return (
    <Button
      type="button"
      variant="outline"
      className="w-fit"
      disabled={answer.isPending}
      onClick={() => answer.mutate({ approved: false })}
    >
      {t.deny}
    </Button>
  )
}
