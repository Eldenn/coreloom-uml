// The command lines of `@coreloom-uml/cli` (apps/cli) the screens show, built in one place so the
// guide (`/cli`) and each element's card say the same thing. Every command names the instance
// (`--api-url`) when it may run before a repository knows it. Keep in step with apps/cli/src/index.ts.

/** How the screens run the CLI: npx fetches the published package. */
export const CLI = 'npx @coreloom-uml/cli'

export type CliCommandKey =
  | 'login'
  | 'loginWithToken'
  | 'logout'
  | 'init'
  | 'pullConfig'
  | 'pull'
  | 'pullDryRun'
  | 'status'
  | 'statusEnv'
  | 'doctor'
  | 'check'
  | 'ciPull'
  | 'hooks'
  | 'skillsAdd'
  | 'mapPush'
  | 'mapPushDryRun'
  | 'checkRequirements'
  | 'checkConformance'
  | 'checkConformancePush'
  | 'setSecretsKey'

/** One command line, its words in `messages.ts` under `cli.commands[key]`. */
export interface CliCommand {
  key: CliCommandKey
  command: string
}

const cmd = (key: CliCommandKey, command: string): CliCommand => ({ key, command })

/** Connecting this machine to the instance, once; `secrets` adds the key of the agent tools. */
export function connectCommands(apiUrl: string, options: { secrets?: boolean } = {}): CliCommand[] {
  return [
    cmd('login', `${CLI} login --api-url ${apiUrl}`),
    cmd('loginWithToken', `${CLI} login --api-url ${apiUrl} --with-token`),
    cmd('logout', `${CLI} logout --api-url ${apiUrl}`),
    cmd('doctor', `${CLI} doctor`),
    ...(options.secrets
      ? [cmd('setSecretsKey', `${CLI} config set-key --secrets --api-url ${apiUrl}`)]
      : []),
  ]
}

/** What a repository that follows agent conventions runs, once set up. */
export function repositoryCommands(): CliCommand[] {
  return [
    cmd('pull', `${CLI} pull`),
    cmd('pullDryRun', `${CLI} pull --dry-run`),
    cmd('status', `${CLI} status`),
    cmd('doctor', `${CLI} doctor`),
    cmd('hooks', 'git config core.hooksPath .githooks'),
  ]
}

/**
 * One agent conventions' commands: write them into a repository, then keep them up to date. With
 * `projectId`, the files are that project's, whichever conventions it follows later.
 */
export function agentConfigCommands(
  apiUrl: string,
  configId: number,
  options: { tools: boolean; projectId?: number | null },
): CliCommand[] {
  const source = options.projectId
    ? `--project ${String(options.projectId)}`
    : `--config ${String(configId)}`
  return [
    cmd('login', `${CLI} login --api-url ${apiUrl}`),
    cmd('pullConfig', `${CLI} pull --api-url ${apiUrl} ${source}`),
    ...repositoryCommands(),
    ...(options.tools
      ? [
          cmd('statusEnv', `${CLI} status --env-example`),
          cmd('setSecretsKey', `${CLI} config set-key --secrets --api-url ${apiUrl}`),
        ]
      : []),
    cmd('check', `${CLI} check --api-url ${apiUrl}`),
    cmd('ciPull', `${CLI} pull --api-url ${apiUrl} ${source} --yes`),
  ]
}

/**
 * Sending a map of the code to a project, and checking it (`<id>` in the guide, which names no
 * project): where its requirements stand with `requirements` (`requirement-verdicts` and its
 * parents on), else, as before, its diagrams against the map (`check --conformance`, deprecated
 * once requirement verdicts replace it, so never offered beside them).
 */
export function codeMapCommands(
  apiUrl: string,
  projectId: number | string,
  options: { requirements: boolean },
): CliCommand[] {
  const id = String(projectId)
  return [
    cmd('mapPush', `${CLI} map push --api-url ${apiUrl} --project ${id}`),
    cmd('mapPushDryRun', `${CLI} map push --api-url ${apiUrl} --project ${id} --dry-run`),
    ...(options.requirements
      ? [
          cmd(
            'checkRequirements',
            `${CLI} check --requirements --api-url ${apiUrl} --project ${id}`,
          ),
        ]
      : [
          cmd('checkConformance', `${CLI} check --conformance --api-url ${apiUrl} --project ${id}`),
          cmd(
            'checkConformancePush',
            `${CLI} check --conformance --push --api-url ${apiUrl} --project ${id}`,
          ),
        ]),
  ]
}

/** Installing one skill the admin approved, for the coding tools named. */
export function skillCommands(apiUrl: string, slug: string): CliCommand[] {
  return [
    cmd('skillsAdd', `${CLI} skills add ${slug} --api-url ${apiUrl} --target claude-code,codex`),
  ]
}

/** The first steps in a repository, for the guide. */
export function setUpCommands(apiUrl: string): CliCommand[] {
  return [
    cmd('init', `${CLI} init --api-url ${apiUrl}`),
    cmd('hooks', 'git config core.hooksPath .githooks'),
  ]
}
