'use client'

// Coreloom UI — Diagram model palette. The diagram editor's list of the elements of the app's
// model (a project's C4 model), beside a C4 view: search it, narrow it to a kind, then drag an
// element onto the drawing or press its Add button; with "Also add its relations", the relations
// to the elements already in the view come with it. Elements the view already shows say so. The
// editor makes the change; the app hands the list in and hears what was added.
import {
  AppWindowIcon,
  CheckIcon,
  ContainerIcon,
  DatabaseIcon,
  ListOrderedIcon,
  type LucideIcon,
  PlusIcon,
  PuzzleIcon,
  UserRoundIcon,
} from 'lucide-react'
import * as React from 'react'

import {
  type DiagramModelElement,
  filterModelElements,
  idsInView,
  type ModelFilter,
  modelKinds,
  type ModelWiring,
} from '@/components/diagram-model'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { UML_MODEL_DRAG_TYPE } from '@/components/ui/uml-diagram'
import { type Messages, useCoreloomI18n } from '@/lib/i18n'
import type { C4ElementKind, UmlSpec } from '@/lib/uml'
import { cn } from '@/lib/utils'

type PaletteText = Messages['diagramEditor']['model']

const KIND_ICONS: Record<C4ElementKind, LucideIcon> = {
  person: UserRoundIcon,
  system: AppWindowIcon,
  container: ContainerIcon,
  component: PuzzleIcon,
}

const SHAPE_ICONS: Partial<Record<NonNullable<DiagramModelElement['shape']>, LucideIcon>> = {
  database: DatabaseIcon,
  queue: ListOrderedIcon,
}

/** One element of the list: dragged onto the drawing, or added with its button. */
function PaletteRow({
  element,
  there,
  disabled,
  hint,
  onAdd,
  t,
}: {
  element: DiagramModelElement
  /** The view already shows it. */
  there: boolean
  disabled: boolean
  /** The id of the line under the list, which says why the button does nothing when locked. */
  hint: string
  onAdd: (id: string) => void
  t: PaletteText
}) {
  const kinds = useCoreloomI18n().messages.diagram.roles
  // A database or queue container shows its shape; the rest their kind.
  const Icon = SHAPE_ICONS[element.shape ?? 'box'] ?? KIND_ICONS[element.kind]
  const movable = !there && !disabled
  const name = there ? t.inViewOf(element.label) : t.add(element.label)
  return (
    <li
      data-in-view={there || undefined}
      draggable={movable}
      onDragStart={(event) => {
        event.dataTransfer.setData(UML_MODEL_DRAG_TYPE, element.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      className={cn(
        'flex items-center gap-2 rounded-md border border-border-subtle bg-background py-1 pr-1 pl-2',
        movable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-fg-secondary" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-5 font-medium text-foreground">
          {element.label}
        </p>
        <p className="flex min-w-0 gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
          <span className="truncate">
            {[kinds[element.kind], element.technology].filter(Boolean).join(' · ')}
          </span>
          {there && <span className="shrink-0 font-medium text-success">{t.inView}</span>}
        </p>
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* Stays a button once added, so focus isn't lost: it then says the element is in view. */}
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="shrink-0 aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
            aria-label={name}
            // Locked: the hint under the list says why nothing can be added.
            {...(disabled ? { 'aria-describedby': hint } : {})}
            {...(movable ? {} : { 'aria-disabled': true })}
            onClick={() => {
              if (movable) onAdd(element.id)
            }}
          >
            {there ? <CheckIcon aria-hidden /> : <PlusIcon aria-hidden />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
    </li>
  )
}

/** The search field and the kind filter. */
function PaletteFilters({
  filter,
  onFilter,
  kinds,
  t,
}: {
  filter: ModelFilter
  onFilter: (filter: ModelFilter) => void
  kinds: readonly C4ElementKind[]
  t: PaletteText
}) {
  const names = useCoreloomI18n().messages.diagram.roles
  return (
    <div className="grid gap-1.5">
      <Input
        type="search"
        aria-label={t.search}
        placeholder={t.search}
        className="h-8 text-[13px]"
        value={filter.query}
        onChange={(event) => {
          onFilter({ ...filter, query: event.target.value })
        }}
      />
      {kinds.length > 1 && (
        <NativeSelect
          size="sm"
          aria-label={t.kind}
          value={filter.kind}
          onChange={(event) => {
            const kind = kinds.find((k) => k === event.target.value) ?? 'all'
            onFilter({ ...filter, kind })
          }}
        >
          <option value="all">{t.allKinds}</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {names[kind]}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  )
}

function ModelPalette({
  elements,
  inView,
  disabled = false,
  relations,
  onRelationsChange,
  onAdd,
}: {
  elements: readonly DiagramModelElement[]
  /** The ids the view already uses. */
  inView: ReadonlySet<string>
  /** The text has problems: nothing can be added until they're fixed. */
  disabled?: boolean
  /** Also add the relations to the elements in the view. */
  relations: boolean
  onRelationsChange: (relations: boolean) => void
  onAdd: (id: string) => void
}) {
  const t = useCoreloomI18n().messages.diagramEditor.model
  const id = React.useId()
  const [filter, setFilter] = React.useState<ModelFilter>({ query: '', kind: 'all' })
  const kinds = modelKinds(elements)
  // A kind the list no longer holds stops filtering.
  const current =
    filter.kind === 'all' || kinds.includes(filter.kind)
      ? filter
      : { ...filter, kind: 'all' as const }
  const shown = filterModelElements(elements, current)
  return (
    <div role="group" aria-labelledby={`${id}-title`} className="grid gap-2">
      <p
        id={`${id}-title`}
        className="font-mono text-[11px] font-semibold tracking-[0.08em] text-fg-secondary uppercase"
      >
        {t.label}
      </p>
      {elements.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">{t.empty}</p>
      ) : (
        <>
          <PaletteFilters filter={current} onFilter={setFilter} kinds={kinds} t={t} />
          <Label className="flex items-start gap-2 text-[12.5px] leading-[18px] font-normal">
            <Checkbox
              checked={relations}
              className="mt-px"
              onCheckedChange={(checked) => {
                onRelationsChange(checked === true)
              }}
            />
            {t.withRelations}
          </Label>
          {shown.length === 0 ? (
            <p className="text-[12.5px] text-muted-foreground">{t.noMatch(current.query.trim())}</p>
          ) : (
            <ul
              aria-labelledby={`${id}-title`}
              className="grid max-h-72 grid-cols-[minmax(0,1fr)] gap-1 overflow-auto"
            >
              {shown.map((element) => (
                <PaletteRow
                  key={element.id}
                  element={element}
                  there={inView.has(element.id)}
                  disabled={disabled}
                  onAdd={onAdd}
                  t={t}
                  hint={`${id}-hint`}
                />
              ))}
            </ul>
          )}
          <p id={`${id}-hint`} className="text-[12px] text-muted-foreground">
            {disabled ? t.locked : t.hint}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * The palette in the drawing's side panel: shown for a C4 drawing that can be changed, when the
 * app hands its model's elements in.
 */
function DrawingPalette({
  model,
  diagram,
  disabled,
  relations,
  onRelationsChange,
}: {
  model: ModelWiring | undefined
  /** Null when read only. */
  diagram: UmlSpec | null
  disabled: boolean
  relations: boolean
  onRelationsChange: (relations: boolean) => void
}) {
  const add = model?.onAdd
  if (!model?.elements || !add || diagram?.kind !== 'c4') return null
  return (
    <ModelPalette
      elements={model.elements}
      inView={idsInView(diagram)}
      disabled={disabled}
      relations={relations}
      onRelationsChange={onRelationsChange}
      onAdd={(id) => {
        add(id, { relations })
      }}
    />
  )
}

export { DrawingPalette, ModelPalette }
