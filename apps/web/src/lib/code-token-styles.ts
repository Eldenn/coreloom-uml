import { type Tag, tags } from '@lezer/highlight'

/** One rule: the Lezer tags it applies to and the CSS it sets (camelCase, as React and CodeMirror take it). */
interface CodeTokenStyle {
  tag: Tag | readonly Tag[]
  color?: string
  fontStyle?: string
  fontWeight?: string
  textDecoration?: string
}

const CODE_TOKEN_STYLES: readonly CodeTokenStyle[] = [
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword, tags.self],
    color: 'color-mix(in oklab, var(--color-chart-2) 85%, var(--color-foreground))',
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp],
    color: 'color-mix(in oklab, var(--color-success) 85%, var(--color-foreground))',
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.unit],
    color: 'color-mix(in oklab, var(--color-warning) 85%, var(--color-foreground))',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'color-mix(in oklab, var(--color-muted-foreground) 80%, var(--color-foreground))',
    fontStyle: 'italic',
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.function(tags.definition(tags.variableName)),
    ],
    color: 'var(--color-info)',
  },
  {
    tag: [tags.typeName, tags.className, tags.namespace, tags.standard(tags.tagName)],
    color: 'color-mix(in oklab, var(--color-chart-4) 72%, var(--color-foreground))',
  },
  {
    tag: [tags.tagName, tags.angleBracket],
    color: 'color-mix(in oklab, var(--color-chart-5) 72%, var(--color-foreground))',
  },
  { tag: [tags.attributeName, tags.propertyName], color: 'var(--color-fg-secondary)' },
  { tag: [tags.heading], color: 'var(--color-primary-text)', fontWeight: '600' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--color-info)', textDecoration: 'underline' },
  { tag: [tags.meta, tags.processingInstruction], color: 'var(--color-muted-foreground)' },
  { tag: tags.invalid, color: 'var(--color-destructive)' },
]

export { CODE_TOKEN_STYLES, type CodeTokenStyle }
