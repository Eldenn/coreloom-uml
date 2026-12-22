import { SKILL_FOLDERS } from '@coreloom-uml/catalog'
import { defineCommand, runMain } from 'citty'
import { checkConformance } from './check-conformance.ts'
import { checkMode } from './check-mode.ts'
import { checkRequirements } from './check-requirements.ts'
import { doctor } from './doctor.ts'
import { CliError, ExitCode } from './errors.ts'
import { githubCredential, githubLogin, githubRun, githubRunArgs } from './github.ts'
import { init } from './init.ts'
import { login, logout } from './instance.ts'
import { terminalIo } from './io.ts'
import { mapPush } from './map-push.ts'
import { mcpRun } from './mcp-run.ts'
import { pull } from './pull.ts'
import { setKey } from './set-key.ts'
import { API_KEY_ENV, API_URL_ENV } from './settings.ts'
import { skillsAdd } from './skills-add.ts'
import { status } from './status.ts'

/** Replaced by the package's version when bundled (see tsup.config.ts). */
declare const __CLI_VERSION__: string

/** Runs a command and turns a `CliError` into its message and exit code. */
async function run(command: () => Promise<ExitCode | number>) {
  try {
    process.exitCode = await command()
  } catch (error) {
    if (!(error instanceof CliError)) throw error
    console.error(`Error: ${error.message}`)
    process.exitCode = error.exitCode
  }
}

const apiUrlArg = {
  type: 'string',
  description: `Coreloom UML API URL (else ${API_URL_ENV}, the manifest's, then the instance of "login")`,
  valueHint: 'url',
} as const

const loginCommand = defineCommand({
  meta: {
    name: 'login',
    description:
      'Connect to a Coreloom UML instance: approve in the browser, and its key is stored for it only; it becomes the default',
  },
  args: {
    'api-url': {
      type: 'string',
      description: `The instance's API URL (or ${API_URL_ENV}; asked when left out)`,
      valueHint: 'url',
    },
    'with-token': {
      type: 'boolean',
      description:
        'Paste a key made in the app (Settings, API keys) instead of the browser; read on standard input outside a terminal',
    },
    github: {
      type: 'boolean',
      description:
        "Get the key gh and Git ask for GitHub tokens with instead, for the manifest's project and the repository you pick in the browser",
    },
  },
  run: ({ args }) =>
    run(async () => {
      if (args.github) {
        if (args['with-token']) {
          throw new CliError('--github is approved in the browser: leave --with-token out.')
        }
        return githubLogin({
          cwd: process.cwd(),
          io: terminalIo(),
          ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        })
      }
      await login({
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        ...(args['with-token'] ? { withToken: true } : {}),
      })
      console.log('Next: in a repository, run "coreloom-uml init".')
      return ExitCode.Ok
    }),
})

const logoutCommand = defineCommand({
  meta: {
    name: 'logout',
    description: "Forget an instance's key (the default instance's unless named)",
  },
  args: { 'api-url': apiUrlArg },
  run: ({ args }) =>
    run(() =>
      logout({ io: terminalIo(), ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}) }),
    ),
})

const initCommand = defineCommand({
  meta: {
    name: 'init',
    description:
      'Set this repository up: connect if needed, pick agent conventions from a list, and pull them',
  },
  args: {
    'api-url': apiUrlArg,
    'dry-run': { type: 'boolean', description: 'Show the plan and the diffs, write nothing' },
    yes: { type: 'boolean', description: 'Do not ask before writing settings, hooks or workflows' },
  },
  run: ({ args }) =>
    run(() =>
      init({
        cwd: process.cwd(),
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        dryRun: args['dry-run'] === true,
        yes: args.yes === true,
      }),
    ),
})

const doctorCommand = defineCommand({
  meta: {
    name: 'doctor',
    description:
      'Check the setup (Node.js, instance, key, repository, Git hooks) and say what to fix',
  },
  args: { 'api-url': apiUrlArg },
  run: ({ args }) =>
    run(() =>
      doctor({
        cwd: process.cwd(),
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
      }),
    ),
})

const pullCommand = defineCommand({
  meta: {
    name: 'pull',
    description:
      "Write the configuration's latest generation into this repository, in managed blocks",
  },
  args: {
    'api-url': apiUrlArg,
    config: {
      type: 'string',
      description:
        'Agent conventions id, from their page URL (required the first time, then read from the manifest)',
      valueHint: 'id',
    },
    project: {
      type: 'string',
      description:
        'Id of the project to write the files of, instead of --config (required when several share them)',
      valueHint: 'id',
    },
    'dry-run': { type: 'boolean', description: 'Show the plan and the diffs, write nothing' },
    yes: { type: 'boolean', description: 'Do not ask; stop with code 2 on a block edited by hand' },
    force: { type: 'boolean', description: 'With --yes, overwrite blocks edited by hand' },
  },
  run: ({ args }) =>
    run(() =>
      pull({
        cwd: process.cwd(),
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        ...(args.config ? { config: args.config } : {}),
        ...(args.project ? { project: args.project } : {}),
        dryRun: args['dry-run'] === true,
        yes: args.yes === true,
        force: args.force === true,
      }),
    ),
})

const statusCommand = defineCommand({
  meta: {
    name: 'status',
    description: 'Compare the managed blocks with the last pull, and list what the tools lack',
  },
  args: {
    'api-url': apiUrlArg,
    'env-example': {
      type: 'boolean',
      description: 'Add the variables the attached APIs read to .env.example (names only)',
    },
  },
  run: ({ args }) =>
    run(() =>
      status({
        cwd: process.cwd(),
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        envExample: args['env-example'] === true,
      }),
    ),
})

const checkCommand = defineCommand({
  meta: {
    name: 'check',
    description:
      'For CI: exit with 0 only when every managed block matches the latest generation ' +
      "(or, with --requirements, when no must requirement's latest verdict fails)",
  },
  args: {
    'api-url': apiUrlArg,
    json: { type: 'boolean', description: 'Print one JSON object instead of text' },
    requirements: {
      type: 'boolean',
      description:
        "Check the latest verdicts of the project's requirements instead (exit 6 when a must one is not met)",
    },
    conformance: {
      type: 'boolean',
      description:
        "Deprecated (use --requirements): check the project's diagrams against a map of the code (no model)",
    },
    project: {
      type: 'string',
      description:
        "--requirements, --conformance: id of the project (else the manifest's, when it names one)",
      valueHint: 'id',
    },
    map: {
      type: 'string',
      description: "--conformance: id of a code map (default: the project's newest ready one)",
      valueHint: 'id',
    },
    push: {
      type: 'boolean',
      description: '--conformance: map this repository and send the map first, then check it',
    },
    graph: {
      type: 'string',
      description: '--conformance --push: a graph.json graphify wrote, instead of running it',
      valueHint: 'path',
    },
    'fail-on': {
      type: 'string',
      description:
        '--requirements: not_met (default) or partial; --conformance: error (default) or warning',
      valueHint: 'level',
    },
    'fail-on-undecidable': {
      type: 'boolean',
      description: '--requirements: an undecidable must requirement fails the check too',
    },
    'require-current': {
      type: 'boolean',
      description: '--requirements: a stale verdict of a must requirement fails the check too',
    },
  },
  run: ({ args }) =>
    run(async () => {
      const mode = checkMode(args)
      if (mode === 'requirements') {
        return checkRequirements({
          cwd: process.cwd(),
          io: terminalIo(),
          ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
          ...(args.project ? { project: args.project } : {}),
          ...(args['fail-on'] ? { failOn: args['fail-on'] } : {}),
          failOnUndecidable: args['fail-on-undecidable'] === true,
          requireCurrent: args['require-current'] === true,
          json: args.json === true,
        })
      }
      if (mode === 'blocks') {
        return status({
          cwd: process.cwd(),
          io: terminalIo(),
          ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
          check: true,
          json: args.json === true,
        })
      }
      return checkConformance({
        cwd: process.cwd(),
        io: terminalIo(),
        ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
        ...(args.project ? { project: args.project } : {}),
        ...(args.map ? { map: args.map } : {}),
        ...(args.graph ? { graph: args.graph } : {}),
        ...(args['fail-on'] ? { failOn: args['fail-on'] } : {}),
        push: args.push === true,
        json: args.json === true,
      })
    }),
})

const configCommand = defineCommand({
  meta: { name: 'config', description: 'Manage the CLI configuration' },
  subCommands: {
    'set-key': defineCommand({
      meta: {
        name: 'set-key',
        description: `Store an API key for any instance, read on standard input (prefer "login"; ${API_KEY_ENV} takes precedence)`,
      },
      args: {
        secrets: {
          type: 'boolean',
          description:
            'Store the key "mcp run" reads tool values with (the secrets ability alone), for one API only',
        },
        'api-url': {
          type: 'string',
          description: `With --secrets: the API it is for (or ${API_URL_ENV}, or the manifest's)`,
          valueHint: 'url',
        },
      },
      run: ({ args }) =>
        run(() =>
          setKey({
            io: terminalIo(),
            cwd: process.cwd(),
            secrets: args.secrets === true,
            ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
          }),
        ),
    }),
  },
})

const mcpCommand = defineCommand({
  meta: { name: 'mcp', description: 'Start the MCP servers the agent conventions declare' },
  subCommands: {
    run: defineCommand({
      meta: {
        name: 'run',
        description:
          "Start a tool's MCP server with its values, read from the API when it starts and kept in memory (what the coding tools' settings run)",
      },
      args: {
        slug: {
          type: 'positional',
          description: 'The tool, as the settings name it',
          required: true,
        },
      },
      run: ({ args }) =>
        run(() => mcpRun({ cwd: process.cwd(), slug: args.slug, io: terminalIo() })),
    }),
  },
})

const githubCommand = defineCommand({
  meta: {
    name: 'github',
    description: 'Run gh and Git with a short-lived GitHub token (after "login --github")',
  },
  subCommands: {
    run: defineCommand({
      meta: {
        name: 'run',
        description:
          'Run a command with a GitHub token in its environment (GH_TOKEN), such as: coreloom-uml github run gh issue list',
      },
      args: {
        command: {
          type: 'positional',
          description: 'The command, then its own arguments, passed on as they are',
          required: true,
        },
      },
      // Reached only with an option before the command: `githubRunArgs` takes the rest.
      run: () =>
        run(async () => {
          throw new CliError(
            'Give the command first: coreloom-uml github run <command> [arguments].',
          )
        }),
    }),
    credential: defineCommand({
      meta: {
        name: 'credential',
        description:
          'Answer Git as its credential helper, for https://github.com only: git config credential.https://github.com.helper "!coreloom-uml github credential"',
      },
      args: {
        operation: {
          type: 'positional',
          description: 'What Git asks: get, store or erase (only get is answered)',
          required: true,
        },
      },
      run: ({ args }) => run(() => githubCredential({ operation: args.operation })),
    }),
  },
})

const mapCommand = defineCommand({
  meta: { name: 'map', description: 'Send a map of the code to a project' },
  subCommands: {
    push: defineCommand({
      meta: {
        name: 'push',
        description:
          'Map this repository with graphify (or read a graph.json) and send the map, never the code',
      },
      args: {
        'api-url': apiUrlArg,
        project: {
          type: 'string',
          description:
            "Id of the project, from its page URL (else the manifest's, when it names one)",
          valueHint: 'id',
        },
        graph: {
          type: 'string',
          description: 'A graph.json graphify wrote, instead of running graphify',
          valueHint: 'path',
        },
        repository: {
          type: 'string',
          description: "Repository web URL (default: the origin remote's, without credentials)",
          valueHint: 'url',
        },
        branch: { type: 'string', description: 'Branch (default: the checked out one)' },
        commit: { type: 'string', description: 'Commit SHA (default: HEAD)', valueHint: 'sha' },
        'dry-run': { type: 'boolean', description: 'Build the map and print it, send nothing' },
      },
      run: ({ args }) =>
        run(() =>
          mapPush({
            cwd: process.cwd(),
            io: terminalIo(),
            ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
            ...(args.project ? { project: args.project } : {}),
            ...(args.graph ? { graph: args.graph } : {}),
            ...(args.repository ? { repository: args.repository } : {}),
            ...(args.branch ? { branch: args.branch } : {}),
            ...(args.commit ? { commit: args.commit } : {}),
            dryRun: args['dry-run'] === true,
          }),
        ),
    }),
  },
})

const skillsCommand = defineCommand({
  meta: { name: 'skills', description: 'Install Agent Skills the admin approved' },
  subCommands: {
    add: defineCommand({
      meta: {
        name: 'add',
        description:
          "Write the approved copy of each skill into each tool's skills folder (.agents/skills by default)",
      },
      args: {
        slugs: {
          type: 'positional',
          description: 'Skill slugs, as the Skills page shows them',
          required: true,
        },
        'api-url': apiUrlArg,
        target: {
          type: 'string',
          description: `Comma-separated tools: ${Object.keys(SKILL_FOLDERS).join(', ')} (default: generic)`,
          valueHint: 'targets',
        },
        'dry-run': { type: 'boolean', description: 'Show what would be written, write nothing' },
        yes: { type: 'boolean', description: "Replace what a skill's folder already holds" },
      },
      run: ({ args }) =>
        run(() =>
          skillsAdd({
            cwd: process.cwd(),
            io: terminalIo(),
            slugs: [...new Set([args.slugs, ...args._])],
            ...(args['api-url'] ? { apiUrl: args['api-url'] } : {}),
            ...(args.target ? { targets: args.target.split(',').map((t) => t.trim()) } : {}),
            dryRun: args['dry-run'] === true,
            yes: args.yes === true,
          }),
        ),
    }),
  },
})

const main = defineCommand({
  meta: {
    name: 'coreloom-uml',
    version: __CLI_VERSION__,
    description: 'Write Coreloom UML agent conventions into a repository and map its code',
  },
  subCommands: {
    login: loginCommand,
    init: initCommand,
    pull: pullCommand,
    status: statusCommand,
    doctor: doctorCommand,
    github: githubCommand,
    logout: logoutCommand,
    check: checkCommand,
    config: configCommand,
    map: mapCommand,
    mcp: mcpCommand,
    skills: skillsCommand,
  },
})

const toRun = githubRunArgs(process.argv.slice(2))
if (toRun) run(() => githubRun(toRun))
else runMain(main)
