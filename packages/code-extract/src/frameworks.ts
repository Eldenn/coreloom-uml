import { field, isRecord } from './jsonc.ts'

/**
 * The frameworks and libraries a reader is written for, recognised from the packages a
 * `package.json` declares (`dependencies`, `devDependencies`, `peerDependencies`), never from
 * the code: each package of a repository gets the readers of what its own manifest declares, so
 * an AdonisJS app and a NestJS app of one monorepo are each read by their own reader, and a
 * package that declares none of them gets the generic level only (files, symbols, outside
 * services, apps and domains from folders).
 */
export const FRAMEWORKS = ['adonis', 'nestjs', 'typeorm', 'prisma'] as const
export type Framework = (typeof FRAMEWORKS)[number]

/** Every reader: what `readFileFacts` runs when it is not told which ones a file's package has. */
export const ALL_FRAMEWORKS: ReadonlySet<Framework> = new Set(FRAMEWORKS)

/** The packages that tell each framework apart; any one of them is enough. */
export const FRAMEWORK_PACKAGES: Record<Framework, readonly string[]> = {
  adonis: ['@adonisjs/core'],
  // `@nestjs/common` alone: a library of a NestJS monorepo, whose controllers are still served.
  nestjs: ['@nestjs/core', '@nestjs/common'],
  typeorm: ['typeorm', '@nestjs/typeorm'],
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
