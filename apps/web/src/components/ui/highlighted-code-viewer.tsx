import * as React from 'react'

import { CodeViewer } from '@/components/ui/code-viewer'
import { codeHighlightLanguage, type CodeToken, highlightLines } from '@/lib/code-highlight'

/** Each line of `code` as coloured tokens once the grammar has loaded; null before, or when unknown. */
function useHighlightedLines(code: string, language: string | undefined): CodeToken[][] | null {
  const [result, setResult] = React.useState<{
    code: string
    language: string | undefined
    lines: CodeToken[][] | null
  } | null>(null)
  React.useEffect(() => {
    let live = true
    highlightLines(code, language).then(
      (lines) => {
        if (live) setResult({ code, language, lines })
      },
      // A grammar that fails to load leaves the code as plain text, which is still readable.
      () => {
        if (live) setResult({ code, language, lines: null })
      },
    )
    return () => {
      live = false
    }
  }, [code, language])
  // Tokens of an older text or language are never shown against the new one.
  return result?.code === code && result.language === language ? result.lines : null
}

function renderTokens(tokens: readonly CodeToken[] | undefined, line: string): React.ReactNode {
  if (!tokens) return line || ' '
  if (!tokens.length) return ' '
  // Keyed by where each token starts on the line: stable, and unique within it.
  let at = 0
  return tokens.map((token) => {
    const start = at
    at += token.text.length
    return token.style ? (
      <span key={start} style={token.style}>
        {token.text}
      </span>
    ) : (
      token.text
    )
  })
}

function HighlightedCodeViewer({ renderLine, ...props }: React.ComponentProps<typeof CodeViewer>) {
  const lines = useHighlightedLines(props.code, props.language)
  const startLine = props.startLine ?? 1
  // The caller's own renderLine wins; else the tokens, once they are there.
  const colour =
    renderLine ??
    (lines
      ? (line: string, number: number) => renderTokens(lines[number - startLine], line)
      : undefined)
  const loading = !renderLine && lines === null && codeHighlightLanguage(props.language) !== null
  // `contents` keeps the box out of the layout: CodeViewer's own classes still place it.
  return (
    <div data-slot="highlighted-code-viewer" aria-busy={loading || undefined} className="contents">
      <CodeViewer {...props} renderLine={colour} />
    </div>
  )
}

export { HighlightedCodeViewer, useHighlightedLines }
