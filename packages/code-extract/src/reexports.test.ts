import { describe, expect, it } from 'vitest'
import { extractFromRepository } from './extract.ts'
import { emptySkipCounts } from './repository.ts'

/**
 * Re-exports followed when a reference is linked (`link-context.ts`): a chain of barrels, and a
 * barrel reached twice, first at the end of a chain too long to follow, then directly.
 */

const MANIFEST = JSON.stringify({
  name: 'api',
  dependencies: { '@nestjs/core': '11.1.6', 'class-validator': '0.14.2' },
})
const DTO = `import { IsString } from 'class-validator'
export class CreateDto {
  @IsString()
  name: string
}`

function controller(name: string, from: string): string {
  return `import { Body, Controller, Post } from '@nestjs/common'
import { CreateDto } from '${from}'
@Controller('${name}')
export class ${name}Controller {
  @Post()
  create(@Body() input: CreateDto) {}
}`
}

function validates(files: Record<string, string>): string[] {
  const result = extractFromRepository({
    files: Object.entries(files).map(([path, text]) => ({ path, text })),
    skipped: emptySkipCounts(),
    bytes: 0,
  })
  if (!result.ok) throw new Error(result.problems.join('\n'))
  return result.map.edges
    .filter((edge) => edge.kind === 'validates')
    .map((edge) => `${edge.from} -> ${edge.to}`)
    .sort()
}

describe('re-exports', () => {
  it('follow a chain of three barrels to the declaration', () => {
    expect(
      validates({
        'package.json': MANIFEST,
        'src/dto/create.dto.ts': DTO,
        'src/dto/index.ts': `export * from './create.dto'`,
        'src/shared/index.ts': `export { CreateDto } from '../dto'`,
        'src/index.ts': `export * from './shared'`,
        'src/a.controller.ts': controller('A', './index'),
      }),
    ).toEqual(['src/dto/create.dto.ts#CreateDto -> src/a.controller.ts#AController.create'])
  })

  it('give a barrel reached directly its whole walk, after a chain too long cut it short', () => {
    // `a` reaches `b4` with one hop left and gives up at `b5`; `z` imports `b4` directly.
    const chain: Record<string, string> = {}
    for (let i = 1; i <= 5; i += 1) chain[`src/b${i}.ts`] = `export * from './b${i + 1}'`
    chain['src/b6.ts'] = `export * from './dto'`
    expect(
      validates({
        'package.json': MANIFEST,
        'src/dto.ts': DTO,
        ...chain,
        'src/a.controller.ts': controller('A', './b1'),
        'src/z.controller.ts': controller('Z', './b4'),
      }),
    ).toEqual(['src/dto.ts#CreateDto -> src/z.controller.ts#ZController.create'])
  })
})
