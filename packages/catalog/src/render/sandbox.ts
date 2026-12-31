// biome-ignore-all lint/suspicious/noTemplateCurlyInString: shell and devcontainer.json variables.
import { CLI_INSTALLS, type CliInstall, GITHUB_CLI_TOOL } from '../cli-tools.ts'
import { TARGET_TEMPLATES } from '../targets/index.ts'
import type { Recommendation } from '../targets/types.ts'
import { TARGETS, Target } from '../targets.ts'
import { GITHUB_CLI_VERSION_NEEDED } from '../version.ts'
import { HASH_MARKERS, wrapManagedBlock } from './managed-block.ts'

/**
 * The sandboxed development container: the one frame that holds whatever the coding tool is,
 * since a tool's own permission settings are not a security boundary and some tools have none.
 * Rendered only when the owner asks for it (`security.sandbox` = `container`).
 *
 * Verified 2026-11-12 against `SANDBOX_SOURCES`, and by starting the container: the image's
 * `node` user may run anything as root (`/etc/sudoers.d/node`), which the firewall script takes
 * away once the rules are in place, and its global npm folder is writable without root. The
 * approach is the one of the reference container for Claude Code (capabilities for the firewall,
 * an allowlist kept in an ipset, GitHub's ranges from its meta endpoint, a check at the end),
 * with these differences: no Dockerfile; DNS only to the container's resolvers; no rule for SSH to
 * any host (a listed host is let through on every port, though: GitHub's SSH is refused only with
 * the GitHub CLI attached) and no access to the host's network; IPv6 refused; rules replaced in one
 * step so the script can run again without opening the network; `.devcontainer` mounted read-only.
 *
 * The Dev Containers extension's settings (`dev.containers.*`, read from its 0.469.0 manifest)
 * have the `machine` scope; whether it honours them from `devcontainer.json` is not documented,
 * so the recommendation asks for them in the user settings too. Nothing in the file can stop
 * the extension from forwarding a running SSH agent.
 *
 * With the GitHub CLI attached (verified 2026-12-22 the same way): `gh` and Coreloom UML's own CLI
 * are installed as root in `/usr/local`, which every shell of the image and `sudo` have on their
 * `PATH`, while npm's global folder belongs to `node`. Both copies of Git in the image read
 * `/etc/gitconfig`. The key sits in a volume named after the instance and the project, or, outside
 * any project, after the container's id, which the Dev Containers tools derive from the folder.
 */
export const SANDBOX_SOURCES = [
  'https://containers.dev/implementors/json_reference/',
  'https://github.com/anthropics/claude-code/tree/main/.devcontainer',
  'https://code.visualstudio.com/remote/advancedcontainers/sharing-git-credentials',
  'https://docs.github.com/en/rest/meta/meta',
] as const

export const DEVCONTAINER_FILE = '.devcontainer/devcontainer.json'
export const FIREWALL_FILE = '.devcontainer/init-firewall.sh'

/** The official Node.js development container image: an exact tag, and the digest it had. */
export const CONTAINER_IMAGE =
  'mcr.microsoft.com/devcontainers/javascript-node:5.2.5-24-bookworm@sha256:1bc82e3350b0da52ca1a1b1b2e7527300bc6fdfd778287e0eed564203d66a68c'

/** The image's non-root user. */
export const USER = 'node'

/** Where the firewall script is copied, out of the assistant's reach, and how it is run. */
const INSTALLED_SCRIPT = '/usr/local/sbin/init-firewall.sh'
const RUN_FIREWALL = `/usr/bin/bash ${INSTALLED_SCRIPT}`

const NPM_REGISTRY = 'registry.npmjs.org'
/** The registries a package manager installs from; any other rule installs from npm's. */
const REGISTRIES: Readonly<Record<string, readonly string[]>> = {
  yarn: [NPM_REGISTRY, 'registry.yarnpkg.com'],
}

export type SandboxInput = {
  targets: readonly Target[]
  /** The `tooling.package-manager` rule held, if any. */
  packageManager?: string
  /** The `security.network` rule held, if any. */
  network?: string
  /**
   * The hosts the attached tools reach (`toolHosts`): host names checked by `agentToolSchema`
   * and `toolHosts`, which hold nothing the script could read as anything but a name.
   */
  toolHosts?: readonly string[]
  /** The slugs of the attached command line tools (`cli-tools.ts`). */
  cliTools?: readonly string[]
  /** Where the container reaches Coreloom UML's API (`sandboxInstance`). */
  instance?: SandboxInstance
  /** The project the files are for, if any. */
  projectId?: number
}

export type SandboxInstance = { host: string; port: number; url: string }

/** This machine, as a container on it reaches it. */
const DOCKER_HOST = 'host.docker.internal'
const LOOPBACK = /^(localhost|127(\.\d+){3})$/
const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/

/**
 * The instance as the container reaches it, from its public address; undefined for anything but a
 * plain one, since the host and the port end in a script root runs. Plain http is for an instance
 * on this machine only: the CLI sends a key there.
 */
export function sandboxInstance(apiUrl: string): SandboxInstance | undefined {
  if (!URL.canParse(apiUrl)) return undefined
  const { protocol, hostname, port, pathname, username, password, search, hash } = new URL(apiUrl)
  const host = LOOPBACK.test(hostname) ? DOCKER_HOST : hostname
  const secure = protocol === 'https:' || (protocol === 'http:' && host === DOCKER_HOST)
  if (!secure || !HOST_NAME.test(host) || port === '0') return undefined
  if (username || password || search || hash || !/^[\w./~-]*$/.test(pathname)) return undefined
  return {
    host,
    port: Number(port) || (protocol === 'https:' ? 443 : 80),
    url: `${protocol}//${host}${port && `:${port}`}${pathname.replace(/\/+$/, '')}`,
  }
}

/**
 * The instance's address for a machine that is not this one (a CI runner): https, off this machine,
 * and plain (`sandboxInstance`), so that it can go in a YAML file as it is.
 */
export function publicInstanceUrl(apiUrl: string): string | undefined {
  // `URL` drops line breaks: an address that holds one is not the one that was typed.
  if (/\s/.test(apiUrl)) return undefined
  const instance = sandboxInstance(apiUrl)
  if (!instance || instance.host === DOCKER_HOST) return undefined
  return instance.url.startsWith('https:') ? instance.url : undefined
}

/** Where the CLI keeps its key and the commit identity. */
const CLI_CONFIG = `/home/${USER}/.config/coreloom-uml`

const GITHUB_MOUNT = new RegExp(
  `^source=(coreloom-uml-github-[a-z0-9.-]+-\\d+),target=${CLI_CONFIG},type=volume$`,
)

/** The command line tools to install: none while the assistant may never use the network. */
const installedClis = ({ cliTools = [], network }: SandboxInput) =>
  network === 'none' ? [] : cliTools

const hasGithubCli = (input: SandboxInput) => installedClis(input).includes(GITHUB_CLI_TOOL.slug)

/** The instance the container must reach: only the GitHub CLI's sign-in needs it. */
const reachedInstance = (input: SandboxInput) => (hasGithubCli(input) ? input.instance : undefined)

const GITHUB_VOLUME_PREFIX = 'coreloom-uml-github-'

const projectVolume = ({ host, port }: SandboxInstance, projectId: number) =>
  `${GITHUB_VOLUME_PREFIX}${host}-${port}-${projectId}`

/**
 * The Docker volume that holds the CLI's key: one per instance and project, so that `coreloom-uml
 * pull` can fill it before the container exists; one per container when either is unknown.
 */
function githubVolume({ instance, projectId }: SandboxInput): string {
  return instance && projectId !== undefined
    ? projectVolume(instance, projectId)
    : 'coreloom-uml-${devcontainerId}'
}

/** Where a generated container finds its GitHub key, and the instance as it reaches it. */
export type ContainerGithubAccess = { volume: string; apiUrl: string }

/** What the files an instance renders for a project say of it: anything else is not its own. */
export function projectGithubAccess(
  instanceUrl: string,
  projectId: number,
): ContainerGithubAccess | null {
  const instance = sandboxInstance(instanceUrl)
  return instance ? { volume: projectVolume(instance, projectId), apiUrl: instance.url } : null
}

/**
 * What a rendered `devcontainer.json` says of its GitHub key; null for one without the GitHub CLI,
 * whose volume is its own, or that cannot reach its instance. The name is checked: it ends in the
 * arguments of `docker`, where a `:` or a `/` would mount something else.
 */
export function containerGithubAccess(devcontainerJson: string): ContainerGithubAccess | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(devcontainerJson)
  } catch {
    return null
  }
  const { mounts, containerEnv } = (parsed ?? {}) as Record<string, unknown>
  const apiUrl = (containerEnv as Record<string, unknown> | undefined)?.CORELOOM_UML_API_URL
  if (!Array.isArray(mounts) || typeof apiUrl !== 'string') return null
  for (const mount of mounts) {
    const volume = typeof mount === 'string' && GITHUB_MOUNT.exec(mount)?.[1]
    if (volume) return { volume, apiUrl }
  }
  return null
}

/** A step of the container's creation that stops it with a clear message when it fails. */
const orStop = (command: string, problem: string) =>
  `{ ${command} || { echo "ERROR: ${problem}" >&2; exit 1; }; }`

/** Installs a package as root, once its checksum is the one the catalog holds. */
function debInstall(slug: string, { deb }: CliInstall): string[] {
  const file = `/tmp/${slug}.deb`
  const packages = Object.entries(deb).map(
    ([architecture, { url, sha256 }]) => `${architecture}) url=${url} sum=${sha256};;`,
  )
  return [
    `case "$(dpkg --print-architecture)" in ${packages.join(' ')} *) echo "ERROR: ${slug} has no package for this processor" >&2; exit 1;; esac`,
    orStop(`curl -fsSL -o ${file} "$url"`, `${slug} could not be downloaded from $url`),
    orStop(
      `echo "$sum  ${file}" | sha256sum -c -`,
      `${slug} was not installed: the package downloaded is not the expected one (SHA-256)`,
    ),
    `sudo dpkg -i ${file}`,
  ]
}

const GITHUB_HELPER = 'credential.https://github.com.helper'

/**
 * Signs `gh` and Git in through Coreloom UML's CLI. No script of an npm package runs as root. The
 * empty helper drops only those the system configuration set before it: Git reads `~/.gitconfig`
 * after, so a helper an editor writes there stays active, behind this one.
 */
const GITHUB_SIGN_IN = [
  orStop(
    `sudo npm install -g --prefix /usr/local --ignore-scripts @coreloom-uml/cli@${GITHUB_CLI_VERSION_NEEDED}`,
    `@coreloom-uml/cli ${GITHUB_CLI_VERSION_NEEDED} could not be installed`,
  ),
  `printf '%s\\n' '#!/bin/sh' 'exec coreloom-uml github run /usr/bin/gh "$@"' | sudo tee /usr/local/bin/gh >/dev/null`,
  'sudo chmod 0755 /usr/local/bin/gh',
  `sudo git config --system --replace-all ${GITHUB_HELPER} ''`,
  `sudo git config --system --add ${GITHUB_HELPER} '!coreloom-uml github credential'`,
  `sudo git config --system include.path ${CLI_CONFIG}/gitconfig`,
  // `-h`: a link left in the volume must not hand a file of root to the user.
  `sudo chown -hR ${USER}:${USER} ${CLI_CONFIG}`,
]

/**
 * The hosts the firewall lets through, by name: the package registry and the hosts of the
 * attached tools (remote MCP servers, APIs, PyPI for a Python server) unless the assistant may
 * never use the network, then the coding tools' own. No rule opens the firewall: `open` gets the
 * same list as `registry`, and more hosts are added by hand in the script.
 */
export function sandboxHosts({ targets, packageManager, network, toolHosts = [] }: SandboxInput) {
  const tools = sandboxTools(targets).flatMap((tool) => tool.hosts)
  const offline = network === 'none'
  const registries = offline ? [] : (REGISTRIES[packageManager ?? ''] ?? [NPM_REGISTRY])
  const attached = offline ? [] : toolHosts
  return { domains: [...new Set([...registries, ...attached, ...tools])], github: !offline }
}

const sandboxTools = (targets: readonly Target[]) =>
  TARGETS.filter((target) => targets.includes(target)).flatMap((target) => {
    const tool = TARGET_TEMPLATES[target].sandbox
    return tool ? [{ ...tool, name: TARGET_TEMPLATES[target].name }] : []
  })

/**
 * `devcontainer.json`, as the JSON object the CLI merges into the file. The workspace is the
 * only folder of the host in the container, and `.devcontainer` is mounted over it read-only so
 * that nothing inside can prepare a weaker container for the next rebuild.
 */
function devcontainer(input: SandboxInput): string {
  const tools = sandboxTools(input.targets)
  const instance = reachedInstance(input)
  const env = Object.assign(
    {},
    ...tools.map((tool) => tool.env ?? {}),
    instance && { CORELOOM_UML_API_URL: instance.url },
  ) as Record<string, string>
  const install = [
    'sudo apt-get update',
    'sudo apt-get install -y --no-install-recommends iptables ipset',
    `sudo install -o root -g root -m 0644 ${FIREWALL_FILE} ${INSTALLED_SCRIPT}`,
    ...(tools.length > 0
      ? [`npm install -g ${tools.map((tool) => `${tool.package}@${tool.version}`).join(' ')}`]
      : []),
    ...installedClis(input).flatMap((slug) => {
      const install = CLI_INSTALLS[slug]
      return install ? debInstall(slug, install) : []
    }),
    ...(hasGithubCli(input) ? GITHUB_SIGN_IN : []),
  ]
  return JSON.stringify(
    {
      image: CONTAINER_IMAGE,
      remoteUser: USER,
      runArgs: [
        '--cap-add=NET_ADMIN',
        '--cap-add=NET_RAW',
        ...(instance?.host === DOCKER_HOST ? [`--add-host=${DOCKER_HOST}:host-gateway`] : []),
      ],
      workspaceMount: 'source=${localWorkspaceFolder},target=/workspace,type=bind',
      workspaceFolder: '/workspace',
      mounts: [
        'source=${localWorkspaceFolder}/.devcontainer,target=/workspace/.devcontainer,type=bind,readonly',
        ...(hasGithubCli(input)
          ? [`source=${githubVolume(input)},target=${CLI_CONFIG},type=volume`]
          : []),
      ],
      ...(Object.keys(env).length > 0 && { containerEnv: env }),
      postCreateCommand: install.join(' && '),
      postStartCommand: `sudo ${RUN_FIREWALL}`,
      waitFor: 'postStartCommand',
      customizations: {
        vscode: {
          settings: {
            'dev.containers.copyGitConfig': false,
            'dev.containers.gitCredentialHelperConfigLocation': 'none',
            'dev.containers.dockerCredentialHelper': false,
          },
        },
      },
    },
    null,
    2,
  )
}

/** The script's lines against SSH, which would let a push go around the narrowed token. */
const RESOLVE_SSH = `# SSH would let a push go around the token gh and Git get here: port 22 is refused to every host,
# those of EXTRA_ALLOWED_DOMAINS included, and so is ssh.github.com, which serves SSH on port 443.
ssh_addresses=$(getent ahostsv4 ssh.github.com | awk '{ print $1 }' | sort -u || true)
[ -n "$ssh_addresses" ] ||
  echo "WARNING: could not resolve ssh.github.com: SSH to GitHub on port 443 is not refused" >&2

`
const REFUSE_SSH = `  echo '-A OUTPUT -p tcp --dport 22 -j REJECT --reject-with icmp-admin-prohibited'
  for address in $ssh_addresses; do
    echo "-A OUTPUT -d $address -j REJECT --reject-with icmp-admin-prohibited"
  done
`

/** The script's lines for Coreloom UML's API, which never stop the start. */
const RESOLVE_INSTANCE = `# Coreloom UML's API, which gives gh its token: on its port only, so never in the list above.
instance_addresses=$(getent ahostsv4 "$INSTANCE_HOST" | awk '{ print $1 }' | sort -u || true)

`
const ALLOW_INSTANCE = `  for address in $instance_addresses; do
    echo "-A OUTPUT -d $address -p tcp --dport $INSTANCE_PORT -j ACCEPT"
  done
`
const CHECK_INSTANCE = `# The work goes on without Coreloom UML: only gh and pushes to GitHub need it.
if [ -z "$instance_addresses" ]; then
  echo "WARNING: could not resolve $INSTANCE_HOST: gh cannot sign in until this script runs again" >&2
elif ! timeout 5 bash -c "</dev/tcp/$INSTANCE_HOST/$INSTANCE_PORT" 2>/dev/null; then
  echo "WARNING: Coreloom UML does not answer on $INSTANCE_HOST:$INSTANCE_PORT: gh cannot sign in" >&2
fi
`

/**
 * The firewall script, in a managed block. Only names from fixed lists go in, never a rule's typed
 * text. It has no `#!` line (the block's marker comes first): it is always run with bash.
 */
function firewall(input: SandboxInput): string {
  const { domains, github } = sandboxHosts(input)
  const instance = reachedInstance(input)
  const refusesSsh = hasGithubCli(input)
  const body = `
# Firewall of the development container: outgoing traffic is refused, except DNS to the
# container's resolvers, the loopback interface and the hosts below. It runs as root each time
# the container starts, from the root-owned copy made when the container is created
# (${INSTALLED_SCRIPT}): rebuild the container after changing this file.
# To let more hosts through (${instance ? '' : 'the Coreloom UML API, '}a private registry), add a line ABOVE this
# block, where a pull leaves it alone:
#   EXTRA_ALLOWED_DOMAINS="${instance ? '' : 'uml.example.com '}registry.example.com"
set -euo pipefail

ALLOWED_DOMAINS="${domains.join(' ')}"
ALLOW_GITHUB=${github ? 1 : 0}
SANDBOX_USER=${USER}
${instance ? `INSTANCE_HOST="${instance.host}"\nINSTANCE_PORT=${instance.port}\n` : ''}
fail() {
  echo "ERROR: $*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || fail "the firewall must be set up as root"

# The new list is built next to the one in use, and takes its place in one step: running this
# again (to refresh addresses that changed) never opens the network.
ipset create -exist allowed-hosts hash:net
ipset destroy allowed-hosts-next 2>/dev/null || true
ipset create allowed-hosts-next hash:net

for domain in $ALLOWED_DOMAINS \${EXTRA_ALLOWED_DOMAINS:-}; do
  [[ "$domain" =~ ^[A-Za-z0-9.-]+$ ]] || fail "not a host name: $domain"
  addresses=$(getent ahostsv4 "$domain" | awk '{ print $1 }' | sort -u || true)
  [ -n "$addresses" ] || fail "could not resolve $domain"
  for address in $addresses; do
    ipset add -exist allowed-hosts-next "$address"
  done
done

if [ "$ALLOW_GITHUB" = 1 ]; then
  ranges=$(curl -fsS --connect-timeout 10 https://api.github.com/meta |
    jq -r '(.web + .api + .git)[]' |
    grep -E '^[0-9]{1,3}(\\.[0-9]{1,3}){3}/[0-9]{1,2}$') ||
    fail "could not read GitHub's address ranges"
  for range in $ranges; do
    ipset add -exist allowed-hosts-next "$range"
  done
fi

${refusesSsh ? RESOLVE_SSH : ''}${instance ? RESOLVE_INSTANCE : ''}ipset swap allowed-hosts-next allowed-hosts
ipset destroy allowed-hosts-next

resolvers=$(awk '$1 == "nameserver" && $2 ~ /^[0-9.]+$/ { print $2 }' /etc/resolv.conf)
{
  echo '*filter'
  echo ':INPUT DROP [0:0]'
  echo ':FORWARD DROP [0:0]'
  echo ':OUTPUT DROP [0:0]'
  echo '-A INPUT -i lo -j ACCEPT'
  echo '-A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT'
  echo '-A OUTPUT -o lo -j ACCEPT'
  echo '-A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT'
  for resolver in $resolvers; do
    echo "-A OUTPUT -d $resolver -p udp --dport 53 -j ACCEPT"
    echo "-A OUTPUT -d $resolver -p tcp --dport 53 -j ACCEPT"
  done
${refusesSsh ? REFUSE_SSH : ''}${instance ? ALLOW_INSTANCE : ''}  echo '-A OUTPUT -m set --match-set allowed-hosts dst -j ACCEPT'
  echo '-A OUTPUT -j REJECT --reject-with icmp-admin-prohibited'
  echo 'COMMIT'
} | iptables-restore

if [ -e /proc/net/if_inet6 ]; then
  {
    echo '*filter'
    echo ':INPUT DROP [0:0]'
    echo ':FORWARD DROP [0:0]'
    echo ':OUTPUT DROP [0:0]'
    echo '-A INPUT -i lo -j ACCEPT'
    echo '-A OUTPUT -o lo -j ACCEPT'
    echo 'COMMIT'
  } | ip6tables-restore
fi

# Whoever is root can remove the rules: leave the user one root command, this script.
echo "$SANDBOX_USER ALL=(root) NOPASSWD: ${RUN_FIREWALL}" >"/etc/sudoers.d/$SANDBOX_USER"
chmod 0440 "/etc/sudoers.d/$SANDBOX_USER"
visudo -cq || fail "the sudo rules are broken"
if runuser -u "$SANDBOX_USER" -- sudo -n true 2>/dev/null; then
  fail "$SANDBOX_USER can still run any command as root, so the firewall can be removed"
fi

if curl -sS -o /dev/null --connect-timeout 5 https://example.com 2>/dev/null; then
  fail "the firewall lets https://example.com through"
fi
for domain in $ALLOWED_DOMAINS; do
  curl -sS -o /dev/null --connect-timeout 10 "https://$domain" ||
    fail "the firewall blocks https://$domain, which it should let through"
  break
done
${instance ? CHECK_INSTANCE : ''}echo "Firewall ready: only the listed hosts can be reached."
`
  return wrapManagedBlock(body, HASH_MARKERS)
}

/** `pull` can only fill a volume it can name: that of a project. */
const signInAdvice = (input: SandboxInput) =>
  githubVolume(input).startsWith(GITHUB_VOLUME_PREFIX)
    ? 'run `coreloom-uml pull` in a terminal on your machine (CLI 0.5.0 or later, with Docker) and approve it in your browser, before or after creating the container; or run `coreloom-uml login --github` in the container. Do it again after 90 days, when the sign-in expires. A rebuild keeps it, in a Docker volume that every container of this project on your machine shares: they all work on the one repository you choose.'
    : 'run `coreloom-uml login --github` once in the container and approve it in your browser; run it again after 90 days, when the sign-in expires. A rebuild keeps it, in a Docker volume of this repository.'

function githubAdvice(input: SandboxInput): string {
  if (!hasGithubCli(input)) {
    return '**GitHub CLI.** `gh` is not installed: your rules keep the assistant off the network, so the firewall blocks GitHub.'
  }
  const instance = reachedInstance(input)
  return [
    `**GitHub CLI.** \`gh\` is installed. To sign it and Git in, ${signInAdvice(input)}`,
    [
      '- Git remotes must use HTTPS (`git remote set-url origin https://github.com/<owner>/<repository>.git`). The firewall refuses SSH to GitHub as far as addresses allow: port 22 to every host, and the addresses `ssh.github.com` had when the container started. The real protection is to keep no SSH key and no forwarded agent in the container.',
      ...(instance
        ? []
        : [
            '- The container cannot reach Coreloom UML: this instance gives no address the container can use. Set `API_URL` in its settings to an `https` address, or to `http://localhost:<port>` for an instance on this machine, then generate again.',
          ]),
      ...(instance?.host === DOCKER_HOST
        ? [
            `- Your instance runs on this machine: the container reaches it as \`${instance.host}\`, on port ${instance.port} only. It must listen on an address the container reaches (\`HOST=0.0.0.0\`, which also opens it to your local network), not on \`localhost\` alone.`,
          ]
        : []),
      '- When Coreloom UML does not answer, the container still starts, with a warning; `gh` and pushes to GitHub fail until it does.',
      '- The assistant can read the token `gh` uses. It lets it, in your name and on the repository you pick only, push to any branch, write issues and pull requests, and read checks and Actions; not change `.github/workflows`. A pushed branch can start the workflows the repository already has, with the secrets they are given. Protect your main branch on GitHub. A token works 8 hours at most; disconnecting GitHub in Coreloom UML stops them all at once.',
    ].join('\n'),
  ].join('\n\n')
}

function recommendation(input: SandboxInput): Recommendation {
  const tools = sandboxTools(input.targets)
  const { domains, github } = sandboxHosts(input)
  const instance = reachedInstance(input)
  const reachable = [
    ...domains,
    ...(github ? ['GitHub'] : []),
    ...(instance ? [`${instance.host} on port ${instance.port}`] : []),
  ]
  const other = TARGETS.filter(
    (target) =>
      target !== Target.Generic &&
      input.targets.includes(target) &&
      !TARGET_TEMPLATES[target].sandbox,
  ).map((target) => TARGET_TEMPLATES[target].name)

  const paragraphs = [
    `A tool's permission settings stop the usual form of a command; they are not a security boundary. \`${DEVCONTAINER_FILE}\` and \`${FIREWALL_FILE}\` describe a container to run the assistant in. Open the repository in it: **Dev Containers: Reopen in Container** in VS Code, or \`devcontainer up --workspace-folder .\` then \`devcontainer exec --workspace-folder . bash\` with the Dev Containers CLI, which forwards nothing from your machine. The container needs Docker, and the capabilities \`NET_ADMIN\` and \`NET_RAW\` for its firewall.`,
    [
      '**What it stops.**',
      '- Reading or changing files outside the repository: the workspace is the only folder of your machine in the container, and `.devcontainer` is read-only inside it.',
      `- Reaching hosts that are not listed: outgoing traffic is refused except DNS and ${reachable.length > 0 ? reachable.join(', ') : 'nothing else'}. The start fails if a blocked host answers.${input.network === 'open' ? ' Your rules let the assistant use the network freely: the container still starts closed, and you add the hosts it needs.' : ''}`,
      '- Removing the firewall: once it is up, the container user has no root access left, except to run the firewall script again. Installing a system package therefore takes a rebuild.',
    ].join('\n'),
    [
      '**What it does not stop.**',
      '- Everything in the workspace is readable and writable: keep `.env` files and keys out of it, and review what the assistant changed before you run it on your machine (scripts in `package.json`, Git hooks, editor tasks).',
      '- A credential inside the container can be sent to any host the firewall lets through, the credential of the assistant included. Give it a key with a spending limit, and no token that can do more than the task needs.',
      '- The firewall allows addresses, not names: a host that shares an address with a listed one gets through, and so does anything hosted by a listed service (a GitHub repository, a published package). DNS queries can carry data out. Addresses are read when the container starts: when a listed host stops answering, run `sudo ' +
        RUN_FIREWALL +
        '` in the container.',
      '- The rules live in the running container and are put back by its start command: start it from VS Code or with `devcontainer up`, never with `docker start`, which leaves the network open.',
      '- VS Code copies your Git configuration into a container and forwards your Git credential helper and a running SSH agent. The file turns the first two off (`dev.containers.copyGitConfig`, `dev.containers.gitCredentialHelperConfigLocation`), but VS Code may only read them from your own settings: set them there too (`false` and `"none"`). Nothing in the file stops the SSH agent from being forwarded: stop it or empty it (`ssh-add -D`) before opening the container, or use the Dev Containers CLI.',
    ].join('\n'),
    `To let another host through (${instance ? '' : 'your Coreloom UML API for `coreloom-uml pull`, '}a private registry), add \`EXTRA_ALLOWED_DOMAINS="host.example.com"\` on a line above the managed block of \`${FIREWALL_FILE}\`, then rebuild the container. Do it from your machine: the assistant cannot.`,
  ]
  if (input.cliTools?.includes(GITHUB_CLI_TOOL.slug)) paragraphs.push(githubAdvice(input))
  if (tools.length > 0) {
    paragraphs.push(
      [
        `**Credentials and prompts.** Nothing is passed in from your machine. In the container: ${tools.map((tool) => `for ${tool.name}, ${tool.credential}`).join('; ')}. To pass a key from your machine instead, add for example \`"remoteEnv": { "NAME": "\${localEnv:NAME}" }\` to \`${DEVCONTAINER_FILE}\`.`,
        `Running without permission prompts (${tools.map((tool) => `\`${tool.unattended}\``).join(', ')}) is acceptable only inside this container, with the firewall up, on a repository you trust; never on your machine.`,
      ].join('\n\n'),
    )
  }
  if (other.length > 0) {
    paragraphs.push(
      `${other.join(' and ')} ${other.length > 1 ? 'run' : 'runs'} in your editor: attach the editor to the container so that the commands it runs stay inside, and add the hosts it calls with \`EXTRA_ALLOWED_DOMAINS\`, which this list does not include.`,
    )
  }
  return {
    target: Target.Generic,
    title: 'Run the assistant in the development container',
    body: paragraphs.join('\n\n'),
  }
}

/** The container's two files, as path and content without a trailing line break, and its advice. */
export function renderSandbox(input: SandboxInput) {
  return {
    files: [
      { path: DEVCONTAINER_FILE, content: devcontainer(input) },
      { path: FIREWALL_FILE, content: firewall(input) },
    ],
    recommendation: recommendation(input),
  }
}
