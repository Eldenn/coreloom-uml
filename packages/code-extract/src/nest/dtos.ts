import { decoratorsFrom, importedName, symbolRef } from '../decorators.ts'
import type { NestFacts } from '../facts.ts'
import { EXTRACT_LIMITS, type ExtractLimits } from '../limits.ts'
import type { FileSymbols } from '../symbols.ts'
import { child, children, is, unwrap } from '../syntax.ts'

/**
 * class-validator DTOs: a class with a property decorated by `class-validator` (`@IsString()`,
 * `@IsEnum(Role)`...), or built from one by a mapped type (`PartialType(CreateUserDto)` of
 * `@nestjs/mapped-types`, `@nestjs/swagger` or `@nestjs/graphql`). Each is a `validator`; the
 * enum an `@IsEnum` checks against is kept as a reference (its values are business words: the
 * map holds the enum's node, never the words).
 */

const CLASS_VALIDATOR = ['class-validator'] as const
const MAPPED_TYPE_PACKAGES = ['@nestjs/mapped-types', '@nestjs/swagger', '@nestjs/graphql'] as const
const MAPPED_TYPES = new Set(['PartialType', 'PickType', 'OmitType', 'IntersectionType'])

export function readDtos(
  symbols: FileSymbols,
  limits: ExtractLimits = EXTRACT_LIMITS,
): { validators: string[]; enumRefs: NestFacts['enumRefs'] } {
  const validators: string[] = []
  const enumRefs: NestFacts['enumRefs'] = []
  for (const declaration of symbols.declarations) {
    if (declaration.kind !== 'class' || declaration.name.length > limits.identifierLength) continue
    const node = declaration.node
    if (!is(node, 'ClassDeclaration', 'ClassExpression')) continue
    const superClass = unwrap(child(node, 'superClass'))
    let isDto =
      is(superClass, 'CallExpression') &&
      MAPPED_TYPES.has(
        importedName(child(superClass, 'callee'), symbols, MAPPED_TYPE_PACKAGES) ?? '',
      )
    const seen = new Set<string>()
    for (const member of children(child(node, 'body'), 'body')) {
      if (!is(member, 'PropertyDefinition')) continue
      for (const call of decoratorsFrom(member, symbols, CLASS_VALIDATOR)) {
        isDto = true
        if (call.name !== 'IsEnum') continue
        const target = symbolRef(call.args[0], symbols)
        const id = JSON.stringify(target)
        if (!target || seen.has(id)) continue
        seen.add(id)
        enumRefs.push({ from: declaration.name, target })
      }
    }
    if (isDto) validators.push(declaration.name)
  }
  return { validators, enumRefs }
}
