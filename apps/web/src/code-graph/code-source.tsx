// The code of a node, read on demand at the map's commit and shown as text in coreloom-ui's
// CodeViewer, coloured with HighlightedCodeViewer's own tokens. Three things hold here, whatever
// the file holds:
// - Text only: every line and token reaches the DOM as a React text node (escaped); nothing is
//   parsed as HTML, Markdown or SVG, and no link is made from it.
// - What the browser would act on without showing it (bidirectional controls, zero-width and other
//   invisible characters: Trojan Source) is replaced by a visible mark naming its code point, and
//   a notice says how many there are.
// - A large answer stays usable: at most `CODE_SOURCE_RANGE_MAX` lines a read, earlier and later
//   lines on demand, and no colouring past `HIGHLIGHT_LIMITS` (one long minified line included).
// Nothing of it is kept (`useCodeSource`): closing the panel drops it.
import * as React from 'react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { CodeViewer } from '@/components/ui/code-viewer'
import { useHighlightedLines } from '@/components/ui/highlighted-code-viewer'
import { Spinner } from '@/components/ui/spinner'
import { codeSourceFailure, useCodeSource } from '@/lib/code-graph'
import {
  type CodeTarget,
  firstWindow,
  type LineWindow,
  markedLines,
  nextWindow,
  pathLine,
} from '@/lib/code-graph-view'
import type { CodeToken } from '@/lib/code-highlight'
import { canHighlight, countHidden, visiblePieces } from '@/lib/code-text'
import { useLocale, useT } from '@/lib/locale'

function extensionOf(path: string): string | undefined {
  const name = path.split('/').at(-1) ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : undefined
}

/** `path:line`, or `path:from-to` for a range to mark. */
function placeOf(target: CodeTarget): string {
  const place = pathLine(target.path, target.line)
  return target.line && target.toLine && target.toLine > target.line
    ? `${place}-${String(target.toLine)}`
    : place
}

export function CodeSource({ mapId, target }: { mapId: number; target: CodeTarget | null }) {
  const t = useT().codeGraph.code
  return (
    <section aria-labelledby="code-source-title" className="flex min-w-0 flex-col gap-2">
      <h3 id="code-source-title" className="m-0 text-[13px] font-semibold text-foreground">
        {t.title}
      </h3>
      {target ? (
        <SourceWindow key={placeOf(target)} mapId={mapId} target={target} />
      ) : (
        <p className="m-0 text-[13px] text-muted-foreground">{t.hint}</p>
      )}
    </section>
  )
}

/** One range of the file at a time; the lines before and after are read when asked for. */
function SourceWindow({ mapId, target }: { mapId: number; target: CodeTarget }) {
  const [range, setRange] = React.useState<LineWindow>(() => firstWindow(target))
  return <SourceBody mapId={mapId} target={target} range={range} onRangeChange={setRange} />
}

function SourceBody({
  mapId,
  target,
  range,
  onRangeChange,
}: {
  mapId: number
  target: CodeTarget
  range: LineWindow
  onRangeChange: (range: LineWindow) => void
}) {
  const t = useT().codeGraph.code
  const source = useCodeSource(mapId, target.path, range)
  if (source.isPending)
    return (
      <p role="status" className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner aria-hidden />
        {t.reading}
      </p>
    )
  if (source.isError) {
    const failure = codeSourceFailure(source.error)
    return (
      <Alert variant={failure === 'other' ? 'destructive' : 'warning'}>
        <AlertDescription className="flex flex-col items-start gap-2">
          <span>{t.failures[failure]}</span>
          {/* A new read only when the owner asks for it: never in a loop. */}
          <Button
            variant="outline"
            size="sm"
            disabled={source.isFetching}
            onClick={() => void source.refetch()}
          >
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
  const answer = source.data
  if (answer.text === null)
    return (
      <p role="status" className="m-0 text-[13px] text-muted-foreground">
        {t.reasons[answer.absence]}
      </p>
    )
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <WindowNav
        shown={{ from: answer.from, to: answer.to }}
        size={range.to - range.from + 1}
        lineCount={answer.lineCount}
        onRangeChange={onRangeChange}
      />
      <SafeCode
        text={answer.text}
        path={target.path}
        title={placeOf(target)}
        startLine={answer.from}
        marked={markedLines(target)}
      />
    </div>
  )
}

/** "Lines 12–211 of 640", and the lines before and after, each read when asked for. */
function WindowNav({
  shown,
  size,
  lineCount,
  onRangeChange,
}: {
  shown: LineWindow
  /** Lines asked for at a time: the next range asks for as many. */
  size: number
  lineCount: number
  onRangeChange: (range: LineWindow) => void
}) {
  const t = useT().codeGraph.code
  const { locale } = useLocale()
  const number = (n: number) => new Intl.NumberFormat(locale).format(n)
  const before = nextWindow(shown, size, lineCount, 'before')
  const after = nextWindow(shown, size, lineCount, 'after')
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
      <span className="mr-auto">
        {t.lines(number(shown.from), number(shown.to), number(lineCount))}
      </span>
      {before && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onRangeChange(before)
          }}
        >
          {t.linesBefore}
        </Button>
      )}
      {after && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onRangeChange(after)
          }}
        >
          {t.linesAfter}
        </Button>
      )}
    </div>
  )
}

/** A hidden character, drawn as its code point instead of being acted on. */
function HiddenMark({ codePoint }: { codePoint: string }) {
  return (
    <span
      data-hidden-char={codePoint}
      className="mx-px rounded-sm bg-warning-subtle px-0.5 text-[11px] text-warning"
    >
      {`⟨${codePoint}⟩`}
    </span>
  )
}

/** A piece of text with each hidden character replaced by its mark; React escapes the rest. */
function SafeText({ text, style }: { text: string; style?: React.CSSProperties }) {
  const content = visiblePieces(text).map((piece) =>
    'hidden' in piece ? (
      <HiddenMark key={piece.at} codePoint={piece.codePoint} />
    ) : (
      <React.Fragment key={piece.at}>{piece.text}</React.Fragment>
    ),
  )
  return style ? <span style={style}>{content}</span> : <>{content}</>
}

function renderTokens(tokens: readonly CodeToken[] | undefined, line: string): React.ReactNode {
  if (!tokens) return line ? <SafeText text={line} /> : ' '
  if (!tokens.length) return ' '
  // Keyed by where each token starts on the line: stable, and unique within it.
  let at = 0
  return tokens.map((token) => {
    const start = at
    at += token.text.length
    return (
      <SafeText key={start} text={token.text} {...(token.style ? { style: token.style } : {})} />
    )
  })
}

function SafeCode({
  text,
  path,
  title,
  startLine,
  marked,
}: {
  text: string
  path: string
  title: string
  startLine: number
  /** The node's line, or the range of a verdict's evidence. */
  marked: readonly number[]
}) {
  const t = useT().codeGraph.code
  const colour = React.useMemo(() => canHighlight(text), [text])
  // No language: no grammar is loaded and no token made, so a long or huge answer stays plain.
  const tokens = useHighlightedLines(text, colour ? extensionOf(path) : undefined)
  const hidden = React.useMemo(() => countHidden(text), [text])
  return (
    <>
      {hidden > 0 && (
        <Alert variant="warning">
          <AlertDescription>{t.hiddenChars(hidden)}</AlertDescription>
        </Alert>
      )}
      {!colour && <p className="m-0 text-[12.5px] text-muted-foreground">{t.plain}</p>}
      <CodeViewer
        code={text}
        title={title}
        startLine={startLine}
        {...(marked.length ? { highlight: [...marked] } : {})}
        renderLine={(content, number) => renderTokens(tokens?.[number - startLine], content)}
        maxHeight="28rem"
      />
    </>
  )
}
