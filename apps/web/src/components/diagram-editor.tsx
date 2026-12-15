'use client'

// Coreloom UI — Diagram editor. Software diagrams as text: Mermaid (class, sequence, state, ER, C4
// and flowcharts as activity diagrams), PlantUML (those, use case, deployment, component and
// package diagrams) or Coreloom's UML JSON on the left, the drawing on the right, problems marked
// on their line. Pasting text in the other syntax switches to it.
// The drawing has its own tools: add elements (or drag them in), connect them, rename in place,
// copy, paste, duplicate, delete, align and arrange, change what's selected in the properties
// panel (a sequence diagram's steps too), undo. Each change is made on the model and the text is
// written again. Elements can be dragged; their positions travel in the text (the JSON's layout, a comment line in Mermaid and PlantUML). Switch formats,
// start from a template, copy, or download the text or an SVG or PNG image. Everything happens in
// the browser: the app keeps the text. Given the app's shared model (a project's C4 model), it
// marks linked elements, hands back Open sheet, Remove from view and a double click that opens a
// lower-level view, and lists the model's elements in a palette to drop into the view.
import * as React from 'react'

import { Drawing } from '@/components/diagram-drawing'
import {
  canWrite,
  type DiagramEditorView,
  type DiagramFormat,
  EXTENSIONS,
  FileTools,
  ProblemList,
} from '@/components/diagram-file-tools'
import { sniffFormat, useFileImport } from '@/components/diagram-import'
import {
  type DiagramModelAddition,
  type DiagramModelElement,
  type DiagramModelRelation,
  modelWiring,
} from '@/components/diagram-model'
import { CodeEditor, type CodeEditorDiagnostic } from '@/components/ui/code-editor'
import type {
  UmlAnnotation,
  UmlContextActions,
  UmlDiagramHandle,
} from '@/components/ui/uml-diagram'
import { useDiagramEditing } from '@/components/use-diagram-editing'
import { type Messages, useCoreloomI18n } from '@/lib/i18n'
import {
  parseUmlJson,
  toUmlJson,
  type UmlDiagramKind,
  umlElementIds,
  type UmlLayout,
  type UmlParseResult,
  type UmlSpec,
} from '@/lib/uml'
import { DIRECTIONS } from '@/lib/uml-arrange'
import { printImage, type UmlDownloadFormat } from '@/lib/uml-image'
import { parseMermaid, toMermaid } from '@/lib/uml-mermaid'
import { isPlantUml, parsePlantUml, toPlantUml } from '@/lib/uml-plantuml'
import { useControllableState } from '@/lib/use-controllable-state'
import { cn } from '@/lib/utils'

interface DiagramEditorProps {
  /** The text (controlled), in `format`. */
  value?: string
  defaultValue?: string
  /** Called with the new text after each edit, import, template or format switch. */
  onValueChange?: (text: string) => void
  /** @deprecated Use `onValueChange`, the name every Coreloom field uses. Removed in 2.0. */
  onChange?: (text: string) => void
  format?: DiagramFormat
  /** Default: mermaid. */
  defaultFormat?: DiagramFormat
  onFormatChange?: (format: DiagramFormat) => void
  /** Each time the text is read: the diagram (null when nothing could be drawn) and its problems. */
  onDiagramChange?: (result: UmlParseResult) => void
  /** Starting points under "New diagram", in Mermaid or PlantUML. Default: one per diagram type. */
  templates?: readonly { kind: UmlDiagramKind; label?: string; text: string }[]
  /**
   * CSS height of both panes on wide screens (they stack on narrow ones). `fill`: the panes take
   * what's left of the height the editor is given (stretched in a grid or a flex column, or a
   * height class). Default: 560px.
   */
  height?: string
  /** File name for Download, without the extension. Default: diagram. */
  fileName?: string
  autoFocus?: boolean
  /** Text beside the drawing (`split`), the drawing alone or the text alone (controlled). */
  view?: DiagramEditorView
  /** Default: split. */
  defaultView?: DiagramEditorView
  onViewChange?: (view: DiagramEditorView) => void
  /** The app's own buttons (Share, say), at the end of the top bar. */
  actions?: React.ReactNode
  /**
   * The text can't be changed: no drawing tools, properties or dragging, and the format and New
   * diagram are off. Copy, Download, zoom and full screen stay. Default: false.
   */
  readOnly?: boolean
  /**
   * Element ids to point out on the drawing without selecting them (the active states of a
   * simulation, say). The text and the selection are left alone.
   */
  highlighted?: readonly string[]
  /**
   * A status on some elements, by id (the findings of a review against the code): a ring and a
   * badge on each. They follow the ids, so an element renamed in the text loses its badge.
   */
  annotations?: readonly UmlAnnotation[]
  /** Makes each badge a button that hands its element's id back (the app shows its findings). */
  onAnnotationSelect?: (element: string) => void
  /**
   * The app's entries in the menu a right-click, a long press or the context-menu key opens on
   * the drawing's elements, members, relations and sequence steps, after the editor's own (Rename,
   * Duplicate, Delete, while the text can be changed). Without it, the menu opens only on a C4
   * diagram for the shared model's entries (`onElementOpen`, or `linked` with `onSheetOpen` or
   * `onRemoveFromView`); otherwise no menu.
   */
  contextActions?: UmlContextActions
  /**
   * Ids of the drawing's elements that belong to a model the app shares between views (a
   * project's C4 model): each gets a small mark, with a tooltip, and its accessible name says so.
   */
  linked?: readonly string[]
  /**
   * The context menu's Open sheet on a linked element (its mark becomes a button too): hands the
   * element's id back, and the app shows its sheet.
   */
  onSheetOpen?: (id: string) => void
  /**
   * While the text can be changed, the context menu's Remove from view on a linked element, in
   * Delete's place: the editor removes it from the text (one undo step), then calls this so the
   * app knows; its model keeps the element. Delete (key, tool, menu, on a selection too) and Cut
   * then call it as well, once for each linked element they take out of the view. Changes typed in
   * the text, Undo and Redo don't: read `onDiagramChange` for those.
   */
  onRemoveFromView?: (id: string) => void
  /**
   * A double click on a C4 software system or container, or the context menu's Open detailed
   * view: the app opens what's inside (its lower-level view). F2 still renames them.
   */
  onElementOpen?: (id: string) => void
  /** The app's breadcrumb (where this view sits among the others), above the top bar. */
  breadcrumb?: React.ReactNode
  /**
   * The elements of the app's model, listed in a Model elements palette beside a C4 drawing: each
   * can be dragged onto it or added with its button, with its relations to the elements already
   * there when asked. Elements the view shows say so. Without it, no palette.
   */
  modelElements?: readonly DiagramModelElement[]
  /** After the palette added an element to the text: its id and the relations drawn with it. */
  onModelElementAdd?: (added: DiagramModelAddition) => void
  /**
   * Ids an element added with the drawing tools, pasted or duplicated must not take though the
   * diagram doesn't use them: the keys of the app's shared model, so a box drawn as “Payments”
   * in this view doesn't silently become the model's `payments`. It takes the next free id
   * (`payments2`) instead; the app can tell the person that `payments` already exists in the
   * model. Elements added from the palette keep their key.
   */
  reservedIds?: readonly string[]
  className?: string
}

const DIAGRAM_TEMPLATES: readonly { kind: UmlDiagramKind; text: string }[] = [
  {
    kind: 'class',
    text: `classDiagram
  class Order {
    +String id
    +place() void
  }
  class LineItem {
    +int quantity
  }
  Order *-- LineItem`,
  },
  {
    kind: 'sequence',
    text: `sequenceDiagram
  actor User
  participant App
  User->>App: Sign in
  App-->>User: Welcome`,
  },
  {
    kind: 'state',
    text: `stateDiagram-v2
  [*] --> Draft
  Draft --> Published : publish
  Published --> [*]`,
  },
  {
    kind: 'er',
    text: `erDiagram
  CUSTOMER ||--o{ ORDER : places
  CUSTOMER {
    string id PK
    string email
  }`,
  },
  {
    kind: 'c4',
    text: `C4Context
  Person(user, "User")
  System(app, "Our app", "What we build")
  Rel(user, app, "Uses")`,
  },
  {
    kind: 'usecase',
    text: `@startuml
left to right direction
actor Customer
rectangle Shop {
  usecase "Place an order" as Order
  usecase "Pay" as Pay
}
Customer -- Order
Order ..> Pay : <<include>>
@enduml`,
  },
  {
    kind: 'activity',
    text: `flowchart TB
  start@{ shape: sm-circ }
  Fill("Fill the cart")
  Paid{"Paid?"}
  Ship("Ship the order")
  done@{ shape: fr-circ }
  start --> Fill --> Paid
  Paid -->|yes| Ship --> done
  Paid -->|no| Fill`,
  },
  {
    kind: 'deployment',
    text: `@startuml
node "Web server" as web {
  artifact "app.jar" as app
}
database "PostgreSQL" as db
web -- db : JDBC
@enduml`,
  },
  {
    kind: 'component',
    text: `@startuml
left to right direction
component "Checkout" as checkout {
  port "api" as api
  component "Cart" as cart
}
interface "Payments" as payments
component "Payment service" as pay
api --> cart : <<delegate>>
pay -- payments
checkout -( payments
@enduml`,
  },
  {
    kind: 'package',
    text: `@startuml
package "Web" as web {
  class "OrderController" as controller
}
package "Domain" as domain {
  class "Order" as order
}
package "Persistence" as persistence {
}
web ..> domain : <<import>>
persistence ..> domain
@enduml`,
  },
]

/** Reads text in any of the formats. */
function parseDiagram(text: string, format: DiagramFormat): UmlParseResult {
  switch (format) {
    case 'json':
      return parseUmlJson(text)
    case 'plantuml':
      return parsePlantUml(text)
    case 'mermaid':
      return parseMermaid(text)
  }
}

/** The diagram as text in `format`, with the positions people dragged (JSON keeps them). */
function writeDiagram(diagram: UmlSpec, format: DiagramFormat): string {
  switch (format) {
    case 'json':
      return toUmlJson(diagram)
    case 'plantuml':
      return toPlantUml(diagram)
    case 'mermaid':
      return toMermaid(diagram)
  }
}

/**
 * A template's text in the current format when that format can hold its kind; otherwise as
 * written, in the format it's written in.
 */
function templateIn(
  template: string,
  format: DiagramFormat,
): { text: string; format: DiagramFormat } {
  const own: DiagramFormat = isPlantUml(template) ? 'plantuml' : 'mermaid'
  const read = parseDiagram(template, own).diagram
  if (format !== own && read && canWrite(read.kind, format))
    return { text: writeDiagram(read, format), format }
  return { text: template, format: own }
}

/**
 * The format to switch to when `next` is text pasted in another syntax; null when typing (a few
 * characters changed) or when it says nothing clear.
 */
function pastedFormat(next: string, previous: string, format: DiagramFormat): DiagramFormat | null {
  if (Math.abs(next.length - previous.length) <= 8) return null
  const sniffed = sniffFormat(next)
  return sniffed && sniffed !== format ? sniffed : null
}

/** Positions only for elements the diagram still has. */
function withLayout(diagram: UmlSpec, layout: UmlLayout | null): UmlSpec {
  if (diagram.kind === 'sequence' || !layout) return diagram
  const ids = new Set(umlElementIds(diagram))
  const kept = Object.fromEntries(Object.entries(layout).filter(([id]) => ids.has(id)))
  const { layout: _old, ...rest } = diagram
  return Object.keys(kept).length ? { ...rest, layout: kept } : rest
}

/** What the editor shows about a reading: the diagram, its name, the status line, the marks. */
function readout(result: UmlParseResult, layout: UmlLayout | null, messages: Messages) {
  const t = messages.diagramEditor
  const diagram = result.diagram ? withLayout(result.diagram, layout) : null
  const kindName = diagram ? messages.diagram.kinds[diagram.kind] : null
  const count = result.problems.length
  const status =
    diagram && kindName && !count
      ? t.status(kindName, umlElementIds(diagram).length)
      : t.problems(count)
  const diagnostics: CodeEditorDiagnostic[] = result.problems
    .filter((p) => p.line > 0)
    .map((p) => ({ line: p.line, severity: p.severity, message: t.problem[p.code] }))
  const invalid = result.problems.some((p) => p.severity === 'error')
  const drawingLabel = kindName ? `${t.preview}: ${kindName}` : t.preview
  return { diagram, kind: diagram?.kind ?? null, drawingLabel, status, diagnostics, invalid }
}

/**
 * The directions the text can keep: Mermaid's C4 has none, PlantUML only left to right (only JSON
 * keeps every one).
 */
function keptDirections(diagram: UmlSpec | null, format: DiagramFormat) {
  if (format === 'json') return DIRECTIONS
  if (format === 'plantuml')
    return diagram?.kind === 'c4' ? [] : DIRECTIONS.filter((d) => d === 'TB' || d === 'LR')
  return diagram?.kind === 'c4' ? [] : DIRECTIONS
}

/** A Mermaid flowchart has no notes: an activity diagram's notes live in PlantUML and JSON only. */
function keepsNotes(diagram: UmlSpec | null, format: DiagramFormat) {
  return !(format === 'mermaid' && diagram?.kind === 'activity')
}

/** Hands a URL to the browser as a file download. */
function save(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}

/** Download as text, or as an image of the drawing; `failed` when an image couldn't be made. */
function useDownload({
  image,
  fileName,
  format,
  text,
}: {
  image: React.RefObject<UmlDiagramHandle | null>
  fileName: string
  format: DiagramFormat
  /** The text to save, read when asked. */
  text: () => string
}) {
  const [failed, setFailed] = React.useState(false)
  const download = (what: DiagramFormat | UmlDownloadFormat) => {
    if (what === 'svg' || what === 'png' || what === 'pdf') {
      setFailed(false)
      const made =
        what === 'pdf'
          ? image.current?.toImage('svg', { light: true }).then((url) => printImage(url, fileName))
          : image.current?.toImage(what).then((url) => {
              save(url, `${fileName}.${what}`)
            })
      made?.catch(() => {
        setFailed(true)
      })
      return
    }
    const blob = new Blob([text()], { type: format === 'json' ? 'application/json' : 'text/plain' })
    const url = URL.createObjectURL(blob)
    save(url, `${fileName}.${EXTENSIONS[format]}`)
    URL.revokeObjectURL(url)
  }
  return { download, failed }
}

/** "Copied" for a moment after copying text. */
function useCopy(text: () => string) {
  const [copied, setCopied] = React.useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(text()).then(() => {
      setCopied(true)
      window.setTimeout(() => {
        setCopied(false)
      }, 1600)
    })
  }
  return { copied, copy }
}

const GRID: Record<DiagramEditorView, string> = {
  split: '@5xl/diagram-editor:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
  drawing: '',
  text: '',
}

/**
 * How tall the panes are on wide screens: a fixed height, or (`fill`) what's left of the editor's
 * own height, shared equally when the text and the drawing stack in a narrow editor. On narrow
 * screens the panes keep the fixed one, 560px when filling.
 */
function paneHeight(height: string) {
  const fill = height === 'fill'
  return {
    style: { '--diagram-editor-h': fill ? '560px' : height } as React.CSSProperties,
    className: cn('lg:auto-rows-[minmax(0,1fr)]', fill ? 'lg:flex-1' : 'lg:h-(--diagram-editor-h)'),
  }
}

// The text a new editor starts with when the app gives none: a small class diagram.
const FIRST_TEMPLATE = DIAGRAM_TEMPLATES[0]?.text ?? ''

/** The editor's text, format and view, each owned by the app or kept here. */
function useEditorState(
  props: Pick<
    DiagramEditorProps,
    | 'value'
    | 'defaultValue'
    | 'onValueChange'
    | 'onChange'
    | 'format'
    | 'defaultFormat'
    | 'onFormatChange'
    | 'view'
    | 'defaultView'
    | 'onViewChange'
  >,
) {
  const [text, setText] = useControllableState({
    value: props.value,
    defaultValue: props.defaultValue ?? FIRST_TEMPLATE,
    onChange: (next: string) => {
      props.onValueChange?.(next)
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- kept working until 2.0
      props.onChange?.(next)
    },
  })
  const [format, setFormat] = useControllableState({
    value: props.format,
    defaultValue: props.defaultFormat ?? 'mermaid',
    onChange: props.onFormatChange,
  })
  const [view, setView] = useControllableState({
    value: props.view,
    defaultValue: props.defaultView ?? 'split',
    onChange: props.onViewChange,
  })
  return { text, setText, format, setFormat, view, setView }
}

/** The text, its marks and the problems under it. */
function TextPane({
  view,
  label,
  problems,
  format,
  fileName,
  invalid,
  ...editor
}: React.ComponentProps<typeof CodeEditor> & {
  view: DiagramEditorView
  format: DiagramFormat
  fileName: string
  /** The text has errors. */
  invalid: boolean
  /** Names the text field. */
  label: React.ReactNode
  problems: React.ReactNode
}) {
  const id = React.useId()
  const split = view === 'split'
  return (
    <div
      className={cn(
        'flex min-h-0 min-w-0 flex-col',
        split &&
          'border-b border-border @5xl/diagram-editor:border-r @5xl/diagram-editor:border-b-0',
      )}
    >
      <p id={`${id}-source`} className="sr-only">
        {label}
      </p>
      <div
        className={cn(
          'min-h-0 lg:h-auto lg:flex-1',
          split ? 'h-[280px]' : 'h-(--diagram-editor-h)',
        )}
      >
        <CodeEditor
          {...editor}
          language={format === 'json' ? 'json' : 'text'}
          path={`${fileName}.${EXTENSIONS[format]}`}
          height="100%"
          className="h-full"
          aria-labelledby={`${id}-source`}
          {...(invalid ? { 'aria-invalid': true } : {})}
        />
      </div>
      {problems}
    </div>
  )
}

/** The app's breadcrumb, on its own row above the top bar. */
function BreadcrumbSlot({ children }: { children: React.ReactNode }) {
  return (
    <div data-slot="diagram-editor-breadcrumb" className="min-w-0 border-b border-border px-3 py-2">
      {children}
    </div>
  )
}

function DiagramEditor({
  onDiagramChange,
  templates = DIAGRAM_TEMPLATES,
  height = '560px',
  fileName = 'diagram',
  autoFocus = false,
  actions,
  readOnly = false,
  highlighted,
  annotations,
  onAnnotationSelect,
  contextActions,
  className,
  ...owned
}: DiagramEditorProps) {
  const { messages } = useCoreloomI18n()
  const t = messages.diagramEditor
  const { text, setText, format, setFormat, view, setView } = useEditorState(owned)
  // Positions dragged on the canvas; null until someone drags (the JSON's own layout applies).
  const [layout, setLayout] = React.useState<UmlLayout | null>(null)

  // Text the tools wrote is read at once (the panels follow the new ids); typing is read when
  // there's time.
  const [written, setWritten] = React.useState<string | null>(null)
  const deferred = React.useDeferredValue(text)
  const source = text === written ? text : deferred
  const result = React.useMemo(() => parseDiagram(source, format), [source, format])
  const { diagram, kind, drawingLabel, status, diagnostics, invalid } = readout(
    result,
    layout,
    messages,
  )
  const editing = useDiagramEditing({
    diagram,
    text,
    layout,
    write: (d) => writeDiagram(d, format),
    setText: (next) => {
      setWritten(next)
      setText(next)
    },
    setLayout,
    t: messages.diagramTools,
    reserved: owned.reservedIds,
  })

  const reported = React.useRef<UmlParseResult | null>(null)
  React.useEffect(() => {
    // Tell the app once per reading, not once per render.
    if (reported.current === result) return
    reported.current = result
    onDiagramChange?.(result)
  }, [result, onDiagramChange])

  const exported = () => (diagram ? writeDiagram(diagram, format) : text)

  const switchFormat = (next: DiagramFormat) => {
    if (next === format) return
    editing.reset()
    // Convert what could be read; text that couldn't stays as it is.
    if (diagram && canWrite(diagram.kind, next)) setText(writeDiagram(diagram, next))
    setFormat(next)
  }

  const changeFormat = (next: DiagramFormat) => {
    if (next !== format) setFormat(next)
  }

  // New text from a template or a file: a fresh start, without the dragged positions.
  const replaceText = (next: { text: string; format: DiagramFormat }) => {
    editing.reset()
    setLayout(null)
    setText(next.text)
    changeFormat(next.format)
  }

  const imports = useFileImport({ format, t, onRead: replaceText })

  const applyTemplate = (template: string) => {
    imports.clear()
    replaceText(templateIn(template, format))
  }

  const type = (next: string) => {
    imports.clear()
    editing.reset()
    setText(next)
    changeFormat(pastedFormat(next, text, format) ?? format)
  }

  const image = React.useRef<UmlDiagramHandle>(null)
  const { download, failed } = useDownload({ image, fileName, format, text: exported })
  const { copied, copy } = useCopy(exported)
  const notice = failed ? t.imageFailed : [editing.notice, imports.notice].find(Boolean)
  const panes = paneHeight(height)
  const model = modelWiring({ diagram, editing, t: t.model }, owned)

  return (
    <section
      data-slot="diagram-editor"
      aria-label={t.label}
      className={cn(
        '@container/diagram-editor flex flex-col overflow-hidden rounded-xl border border-border bg-card',
        className,
      )}
      style={panes.style}
    >
      {owned.breadcrumb !== undefined && <BreadcrumbSlot>{owned.breadcrumb}</BreadcrumbSlot>}
      <FileTools
        t={t}
        format={format}
        onFormat={switchFormat}
        onTemplate={applyTemplate}
        onImport={imports.importFile}
        onCopy={copy}
        copied={copied}
        onDownload={download}
        drawn={Boolean(diagram)}
        templates={templates}
        status={[notice, status].filter(Boolean).join(' · ')}
        kinds={messages.diagram.kinds}
        kind={kind}
        readOnly={readOnly}
        view={view}
        onView={setView}
        actions={actions}
      />
      <div className={cn('grid min-h-0', panes.className, GRID[view])}>
        {view !== 'drawing' && (
          <TextPane
            view={view}
            label={t.source}
            value={text}
            onValueChange={type}
            readOnly={readOnly}
            format={format}
            fileName={fileName}
            invalid={invalid}
            diagnostics={diagnostics}
            autoFocus={autoFocus}
            problems={<ProblemList problems={result.problems} t={t} />}
          />
        )}
        {view !== 'text' && (
          <Drawing
            diagram={diagram}
            label={drawingLabel}
            locked={result.problems.length > 0}
            readOnly={readOnly}
            // With onRemoveFromView, Delete and Cut tell the app about the linked elements removed.
            editing={model.removals ? { ...editing, ...model.removals } : editing}
            directions={keptDirections(diagram, format)}
            notes={keepsNotes(diagram, format)}
            {...(highlighted ? { highlighted } : {})}
            imageRef={image}
            onLayoutChange={setLayout}
            review={{
              ...(annotations ? { annotations } : {}),
              ...(onAnnotationSelect ? { onAnnotationSelect } : {}),
            }}
            contextActions={contextActions}
            model={model}
          />
        )}
      </div>
    </section>
  )
}

export {
  canWrite,
  DIAGRAM_TEMPLATES,
  DiagramEditor,
  type DiagramEditorProps,
  type DiagramEditorView,
  type DiagramFormat,
  type DiagramModelAddition,
  type DiagramModelElement,
  type DiagramModelRelation,
  parseDiagram,
  writeDiagram,
}
