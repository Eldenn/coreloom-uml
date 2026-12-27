import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { signInAddress } from '@/lib/coreloom-auth'
import type { SignInError } from '@/lib/landing'
import { useT } from '@/lib/locale'

/** The sign-in of an instance that leaves accounts to Coreloom Auth: one way in, no field here. */
export function CoreloomSignIn({ returnTo, error }: { returnTo: string; error?: SignInError }) {
  const t = useT().login
  return (
    <Card className="gap-5 px-6 py-6">
      <CardHeader className="text-center">
        <CardTitle asChild className="m-0 text-[22px]">
          <h1>{t.coreloomTitle}</h1>
        </CardTitle>
        <CardDescription className="text-[14px]">{t.coreloomDescription}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{t.coreloomErrors[error]}</AlertDescription>
          </Alert>
        ) : null}
        <Button asChild className="w-full">
          <a href={signInAddress(returnTo)}>{t.coreloomSubmit}</a>
        </Button>
      </CardContent>
    </Card>
  )
}
