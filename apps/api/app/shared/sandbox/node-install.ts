/** A Node release for an E2B template: its version and the sha256 of its linux-x64 `.tar.xz`. */
export type NodeRelease = { readonly version: string; readonly sha256: string }

/**
 * The folder `nodeInstallCommands` installs `release` into: its binary is
 * `${nodeHome(release)}/bin/node`, which a command can run by that path whatever `PATH` says.
 */
export function nodeHome(release: NodeRelease): string {
  return `/opt/node-v${release.version}`
}

/**
 * The template build steps (as root) installing `release` from nodejs.org, checked against its
 * sha256. `base` ships its own Node (20) in `/usr/local`: extracting another over it mixes two npm
 * installs, and npm then fails. So Node goes to a folder of its own (`nodeHome`) and its binaries
 * are linked over the old ones.
 */
export function nodeInstallCommands(release: NodeRelease): string[] {
  const { version, sha256 } = release
  const archive = `node-v${version}-linux-x64.tar.xz`
  const home = nodeHome(release)
  return [
    `curl -fsSL -o /tmp/${archive} https://nodejs.org/dist/v${version}/${archive}`,
    `echo "${sha256}  /tmp/${archive}" | sha256sum -c -`,
    `mkdir -p ${home} && tar -xJf /tmp/${archive} -C ${home} --strip-components=1 --no-same-owner`,
    `rm -f /tmp/${archive}`,
    `for bin in node npm npx corepack; do ln -sf ${home}/bin/$bin /usr/local/bin/$bin; done`,
  ]
}
