import { field, isRecord } from './jsonc.ts'

/**
 * The frameworks a structural reader is written for (routes, migrations, models, an
 * application's own facts, Prisma schemas), recognised from the packages a `package.json`
 * declares (`dependencies`, `devDependencies`, `peerDependencies`), never from the code. Each
 * package gets the readers of what its own manifest declares, else of what its nearest ancestor
 * package declares (`ProjectLayout.frameworksOf`): an AdonisJS app and a NestJS app of one
 * monorepo are each read by their own reader, an app of a workspace whose dependencies are
 * hoisted to the root manifest still gets its reader, and a package under none gets the generic
 * level only. The readers that recognise what they read by its import alone (VineJS validators,
 * class-validator DTOs, TypeORM entities) run on every package.
 */
export const FRAMEWORKS = ['adonis', 'nestjs', 'prisma'] as const
export type Framework = (typeof FRAMEWORKS)[number]

/** Every reader: what `readFileFacts` runs when it is not told which ones a file's package has. */
export const ALL_FRAMEWORKS: ReadonlySet<Framework> = new Set(FRAMEWORKS)

/** The packages that tell each framework apart; any one of them is enough. */
export const FRAMEWORK_PACKAGES: Record<Framework, readonly string[]> = {
  adonis: ['@adonisjs/core'],
  // `@nestjs/common` alone: a library of a NestJS monorepo, whose controllers are still served.
  nestjs: ['@nestjs/core', '@nestjs/common'],
  prisma: ['prisma', '@prisma/client'],
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies'] as const

/** The frameworks a parsed `package.json` declares (none for anything but an object). */
export function frameworksOf(manifest: unknown): Set<Framework> {
  const found = new Set<Framework>()
  if (!isRecord(manifest)) return found
  const declared = new Set<string>()
  for (const name of DEPENDENCY_FIELDS) {
    const dependencies = field(manifest, name)
    if (isRecord(dependencies)) for (const key of Object.keys(dependencies)) declared.add(key)
  }
  for (const framework of FRAMEWORKS) {
    if (FRAMEWORK_PACKAGES[framework].some((name) => declared.has(name))) found.add(framework)
  }
  return found
}
