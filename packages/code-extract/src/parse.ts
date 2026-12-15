import { parse } from '@babel/parser'
import { isNode, type SyntaxNode } from './syntax.ts'

/**
 * The one file that knows the parser: `@babel/parser`, asked for ESTree (`estree` plugin), so
 * that the readers depend on ESTree only (see `syntax.ts`). It parses, never evaluates: no code
 * of the repository runs. To swap the parser (typescript-estree, for one), change this file.
 */

export type ParseResult =
  | { ok: true; program: SyntaxNode }
  /** `syntax`: not valid code; `depth`: nested past what the parser's stack holds. */
  | { ok: false; reason: 'syntax' | 'depth' }

/** The languages the readers parse, from the file's extension; null for any other file. */
export function sourceLanguage(path: string): 'ts' | 'tsx' | 'js' | null {
  if (/\.d\.[cm]?ts$/.test(path)) return null
  if (/\.[cm]?ts$/.test(path)) return 'ts'
  if (/\.tsx$/.test(path)) return 'tsx'
  if (/\.(?:[cm]?js|jsx)$/.test(path)) return 'js'
  return null
}

export function parseSource(path: string, text: string): ParseResult {
  const language = sourceLanguage(path)
  if (language === null) return { ok: false, reason: 'syntax' }
  const plugins: NonNullable<Parameters<typeof parse>[1]>['plugins'] = [
    ['estree', { classFeatures: true }],
    // TypeScript's own decorators (`experimentalDecorators`), which AdonisJS and NestJS use.
    'decorators-legacy',
  ]
  if (language !== 'js') plugins.push('typescript')
  if (language !== 'ts') plugins.push('jsx')
  try {
    const file = parse(text, {
      sourceType: 'module',
      plugins,
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      attachComment: false,
      tokens: false,
    })
    const program = (file as unknown as { program?: unknown }).program
    return isNode(program) ? { ok: true, program } : { ok: false, reason: 'syntax' }
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? 'depth' : 'syntax' }
  }
}
