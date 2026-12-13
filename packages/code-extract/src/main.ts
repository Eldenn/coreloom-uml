import { readFile, stat, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { extractCodeMap } from './extract.ts'
import { EXTRACT_LIMITS } from './limits.ts'

/**
 * The sandbox's entry point (the bundle `dist/code-extract.mjs`, run by the GitHub import's
 * `EXTRACT` line): `node code-extract.mjs <root> <graph.json> <map.json.gz>` reads graphify's
 * graph and the clone at `<root>`, and writes the merged map, gzipped. It prints nothing (only
 * the map leaves the sandbox), reads no environment variable and touches no network. Exit
 * codes: 0 the map is written, 2 it could not be built (a graph past `graphBytes`, a map file
 * already there), 64 wrong arguments.
 */
export const EXTRACT_EXIT = { ok: 0, failed: 2, usage: 64 } as const

async function main(args: readonly string[]): Promise<number> {
  const [root, graphPath, outPath] = args
  if (!root || !graphPath || !outPath || args.length !== 3) return EXTRACT_EXIT.usage
  let graph: unknown
  try {
    // Refused before it is read: parsing a huge graph would only end on the heap limit.
    if ((await stat(graphPath)).size > EXTRACT_LIMITS.graphBytes) return EXTRACT_EXIT.failed
    graph = JSON.parse(await readFile(graphPath, 'utf8')) as unknown
  } catch {
    return EXTRACT_EXIT.failed
  }
  const result = await extractCodeMap(root, { graph, graphRoot: root })
  if (!result.ok) return EXTRACT_EXIT.failed
  // Created, never written through a file or a link already there (`wx`).
  await writeFile(outPath, await promisify(gzip)(JSON.stringify(result.map)), {
    flag: 'wx',
    mode: 0o600,
  })
  return EXTRACT_EXIT.ok
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  () => {
    process.exitCode = EXTRACT_EXIT.failed
  },
)
