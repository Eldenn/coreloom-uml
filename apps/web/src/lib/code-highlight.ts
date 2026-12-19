import { highlightTree, tagHighlighter } from '@lezer/highlight'
import type * as React from 'react'

import { CODE_TOKEN_STYLES } from '@/lib/code-token-styles'

type CodeHighlightLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'jsx'
  | 'json'
  | 'css'
  | 'html'
  | 'markdown'
  | 'python'
  | 'sql'

/** A piece of one line: its text and, for a token, its colour and style. */
interface CodeToken {
  text: string
  style?: React.CSSProperties
}

type Tree = Parameters<typeof highlightTree>[0]
interface CodeParser {
  parse: (input: string) => Tree
}

const ALIASES: Record<string, CodeHighlightLanguage> = {
  ts: 'typescript',
  typescript: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'json',
  css: 'css',
  html: 'html',
  htm: 'html',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  python: 'python',
  sql: 'sql',
}

/** A language name or file extension ("ts", "Python", ".sql") → a supported language, or null. */
function codeHighlightLanguage(name: string | undefined): CodeHighlightLanguage | null {
  if (!name) return null
  return ALIASES[name.trim().toLowerCase().replace(/^\./, '')] ?? null
}

async function javascriptParser(dialect: string): Promise<CodeParser> {
  const { parser } = await import('@lezer/javascript')
  return dialect ? parser.configure({ dialect }) : parser
}

// One loader per language: the import runs on the first call only, so an app pays for a grammar
// when it first shows code in that language.
const LOADERS: Record<CodeHighlightLanguage, () => Promise<CodeParser>> = {
  typescript: () => javascriptParser('ts'),
  tsx: () => javascriptParser('ts jsx'),
  javascript: () => javascriptParser(''),
  jsx: () => javascriptParser('jsx'),
  json: async () => (await import('@codemirror/lang-json')).jsonLanguage.parser,
  css: async () => (await import('@codemirror/lang-css')).cssLanguage.parser,
  html: async () => (await import('@codemirror/lang-html')).htmlLanguage.parser,
  markdown: async () => (await import('@codemirror/lang-markdown')).markdownLanguage.parser,
  python: async () => (await import('@codemirror/lang-python')).pythonLanguage.parser,
  sql: async () => (await import('@codemirror/lang-sql')).StandardSQL.language.parser,
}

const parsers = new Map<CodeHighlightLanguage, Promise<CodeParser>>()

function loadParser(language: CodeHighlightLanguage): Promise<CodeParser> {
  let parser = parsers.get(language)
  if (!parser) {
    parser = LOADERS[language]()
    // A failed load (a chunk the network lost) may be tried again later.
    parser.catch(() => parsers.delete(language))
    parsers.set(language, parser)
  }
  return parser
}

// Each rule of CODE_TOKEN_STYLES gets a class named by its index; a token with several tags gets
// several classes, merged into one style in rule order.
const highlighter = tagHighlighter(
  CODE_TOKEN_STYLES.map((rule, i) => ({ tag: rule.tag, class: String(i) })),
)

function styleOf(classes: string, cache: Map<string, React.CSSProperties>): React.CSSProperties {
  const known = cache.get(classes)
  if (known) return known
  const style: React.CSSProperties = {}
  for (const name of classes.split(' ')) {
    const { tag: _tag, ...css } = CODE_TOKEN_STYLES[Number(name)] ?? { tag: [] }
    Object.assign(style, css)
  }
  cache.set(classes, style)
  return style
}

/** The text as CodeViewer splits it: newlines unified, one trailing newline dropped. */
function normaliseCode(code: string): string {
  return code.replace(/\r\n?/g, '\n').replace(/\n$/, '')
}

/** Cuts `text` into lines of tokens; `ranges` are the coloured spans, in order, not overlapping. */
function splitLines(
  text: string,
  ranges: readonly { from: number; to: number; style: React.CSSProperties }[],
): CodeToken[][] {
  const lines: CodeToken[][] = [[]]
  const push = (piece: string, style?: React.CSSProperties) => {
    const parts = piece.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines.at(-1)?.push(style ? { text: part, style } : { text: part })
    })
  }
  let at = 0
  for (const range of ranges) {
    if (range.from > at) push(text.slice(at, range.from))
    push(text.slice(range.from, range.to), range.style)
    at = range.to
  }
  if (at < text.length) push(text.slice(at))
  return lines
}

/** Colours `code` with an already loaded parser: one parse of the whole text. */
function highlightWith(code: string, parser: CodeParser): CodeToken[][] {
  const text = normaliseCode(code)
  const cache = new Map<string, React.CSSProperties>()
  const ranges: { from: number; to: number; style: React.CSSProperties }[] = []
  highlightTree(parser.parse(text), highlighter, (from, to, classes) => {
    ranges.push({ from, to, style: styleOf(classes, cache) })
  })
  return splitLines(text, ranges)
}

/**
 * Each line of `code` as coloured tokens (lines split as CodeViewer splits them), or null when the
 * language isn't one of the supported ones.
 */
async function highlightLines(
  code: string,
  language: string | undefined,
): Promise<CodeToken[][] | null> {
  const supported = codeHighlightLanguage(language)
  if (!supported) return null
  return highlightWith(code, await loadParser(supported))
}

export {
  type CodeHighlightLanguage,
  codeHighlightLanguage,
  type CodeToken,
  highlightLines,
  normaliseCode,
}
