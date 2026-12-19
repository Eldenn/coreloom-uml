// A project's Model tab (behind the `architecture-model` flag): the elements of its architecture
// model as a tree, searched and filtered in the browser, and the sheet of the one picked, beside
// the tree on a wide screen and in a side sheet on a phone. New elements are created here without
// drawing them; the sheet adds their relations. With `architecture-agents` too, the changes coding
// agents and the code maps propose wait above the tree ("To review"), and the ended ones below;
// with `code-maps` too, the links to code suggested by name follow them.
import {
  MODEL_ELEMENT_KIND_LIST,
  MODEL_ELEMENT_STATUSES,
  type ModelElementKind,
  type ModelElementStatus,
} from '@coreloom-uml/uml'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  BoxesIcon,
  BoxIcon,
  ComponentIcon,
  type LucideIcon,
  PlusIcon,
  UserIcon,
} from 'lucide-react'
import * as React from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { branchIds, TreeView, type TreeViewNode } from '@/components/ui/tree-view'
import { useIsMobile } from '@/hooks/use-mobile'
import { useT } from '@/lib/locale'
import { type ModelElement, useProjectModel } from '@/lib/model'
import { AdoptionPanel } from '@/model/adoption-panel'
import { CodeLinkSuggestions } from '@/model/code-link-suggestions'
import { ElementForm } from '@/model/element-form'
import { ElementSheet } from '@/model/element-sheet'
import {
  filtersActive,
  matchCount,
  modelTree,
  type ModelTreeFilters,
  type ModelTreeItem,
  NO_FILTER,
} from '@/model/model-tree'
import {
  ProposalHistory,
  ProposalReviewProvider,
  ProposalsToReview,
} from '@/model/proposals-review'

const KIND_ICON: Record<ModelElementKind, LucideIcon> = {
  person: UserIcon,
  system: BoxesIcon,
  container: BoxIcon,
  component: ComponentIcon,
}

const ALL = 'all'

interface ModelTabProps {
  projectId: number
}

export function ModelTab({ projectId }: ModelTabProps) {
  const t = useT().model
  // The element whose sheet is open lives in the address: `?tab=model&element=<id>`.
  const selected = useSearch({ from: '/_authed/projects/$projectId', select: (s) => s.element })
  const navigate = useNavigate({ from: '/projects/$projectId' })
  const onSelectedChange = (element: number | undefined) =>
    void navigate({ search: { tab: 'model', element }, replace: true })
  const model = useProjectModel(projectId)
  const [filters, setFilters] = React.useState<ModelTreeFilters>(NO_FILTER)
  const [creating, setCreating] = React.useState(false)
  const newButton = React.useRef<HTMLButtonElement>(null)

  if (model.isPending) return <Skeleton className="h-64 w-full" />
  if (model.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>{t.loadFailed}</AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="sm" onClick={() => void model.refetch()}>
            {t.retry}
          </Button>
        </AlertDescription>
      </Alert>
    )

  const elements = model.data.elements
  const open = elements.some((e) => e.id === selected) ? selected : undefined

  return (
    <ProposalReviewProvider>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="m-0 max-w-prose text-sm text-muted-foreground">{t.intro}</p>
          <Button
            ref={newButton}
            variant="outline"
            onClick={() => {
              setCreating(true)
            }}
          >
            <PlusIcon /> {t.newElement}
          </Button>
        </div>
        <ProposalsToReview projectId={projectId} />
        <CodeLinkSuggestions
          projectId={projectId}
          elements={elements}
          // The part went with its last suggestion: "New element" stays.
          focusAfterLast={() => newButton.current?.focus()}
        />
        <AdoptionPanel projectId={projectId} modelKeys={elements.map((element) => element.key)} />
        {elements.length === 0 ? (
          <Empty className="border py-10">
            <EmptyHeader>
              <EmptyTitle>{t.emptyTitle}</EmptyTitle>
              <EmptyDescription>{t.emptyDescription}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
            <ModelTree
              elements={elements}
              filters={filters}
              onFiltersChange={setFilters}
              selected={open}
              onSelect={onSelectedChange}
            />
            <SheetPanel
              projectId={projectId}
              elementId={open}
              elements={elements}
              onSelect={onSelectedChange}
              // The tree item and the sheet went with the element: "New element" stays.
              focusAfterDelete={() => newButton.current?.focus()}
            />
          </div>
        )}
        <ProposalHistory projectId={projectId} />
        <Dialog open={creating} onOpenChange={setCreating}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{t.newElement}</DialogTitle>
            </DialogHeader>
            {creating && (
              <ElementForm
                projectId={projectId}
                elements={elements}
                onDone={(element) => {
                  setCreating(false)
                  onSelectedChange(element.id)
                }}
                onCancel={() => {
                  setCreating(false)
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
    </ProposalReviewProvider>
  )
}

/** The search, the two filters and the tree's groups. */
function ModelTree({
  elements,
  filters,
  onFiltersChange,
  selected,
  onSelect,
}: {
  elements: readonly ModelElement[]
  filters: ModelTreeFilters
  onFiltersChange: (filters: ModelTreeFilters) => void
  selected: number | undefined
  onSelect: (elementId: number) => void
}) {
  const t = useT().model
  const sections = modelTree(elements, filters)
  const active = filtersActive(filters)
  const countId = React.useId()
  return (
    <Card className="gap-3 py-4">
      <CardContent className="flex flex-col gap-3 px-4">
        <Input
          type="search"
          value={filters.search}
          onChange={(e) => {
            onFiltersChange({ ...filters, search: e.target.value })
          }}
          placeholder={t.search}
          aria-label={t.search}
          aria-describedby={countId}
        />
        <div className="grid grid-cols-2 gap-2">
          <FilterSelect
            label={t.kind}
            value={filters.kind}
            allLabel={t.allKinds}
            options={MODEL_ELEMENT_KIND_LIST.map((value) => ({ value, label: t.kinds[value] }))}
            onChange={(kind) => {
              onFiltersChange({ ...filters, kind: kind as ModelElementKind | typeof ALL })
            }}
          />
          <FilterSelect
            label={t.status}
            value={filters.status}
            allLabel={t.allStatuses}
            options={MODEL_ELEMENT_STATUSES.map((value) => ({ value, label: t.statuses[value] }))}
            onChange={(status) => {
              onFiltersChange({ ...filters, status: status as ModelElementStatus | typeof ALL })
            }}
          />
        </div>
        <p id={countId} className="m-0 text-[13px] text-muted-foreground" aria-live="polite">
          {t.matches(matchCount(sections))}
        </p>
        {sections.length === 0 ? (
          <div className="flex flex-col items-start gap-2">
            <p className="m-0 text-[14px] text-muted-foreground">{t.noMatch}</p>
            {active && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  onFiltersChange(NO_FILTER)
                }}
              >
                {t.clearFilters}
              </Button>
            )}
          </div>
        ) : (
          sections.map((section) => (
            <TreeSection
              // Opened whole again when the filters change, so every match shows.
              key={`${section.group}:${JSON.stringify(filters)}`}
              title={t.groups[section.group]}
              nodes={section.items.map((item) => treeNode(item, t))}
              selected={selected}
              onSelect={onSelect}
            />
          ))
        )}
      </CardContent>
    </Card>
  )
}

function FilterSelect({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string
  value: string
  allLabel: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** One group of the tree, under its heading. */
function TreeSection({
  title,
  nodes,
  selected,
  onSelect,
}: {
  title: string
  nodes: TreeViewNode[]
  selected: number | undefined
  onSelect: (elementId: number) => void
}) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="m-0 text-[13px] font-medium text-muted-foreground">
        {title}
      </h3>
      <TreeView
        nodes={nodes}
        aria-labelledby={id}
        defaultExpanded={branchIds(nodes)}
        selectionMode="single"
        selected={selected === undefined ? null : String(selected)}
        onSelectedChange={(nodeId) => {
          onSelect(Number(nodeId))
        }}
      />
    </section>
  )
}

function treeNode(item: ModelTreeItem<ModelElement>, t: ReturnType<typeof useT>['model']) {
  const { element } = item
  const Icon = KIND_ICON[element.kind]
  const node: TreeViewNode = {
    id: String(element.id),
    label: element.label,
    icon: <Icon aria-hidden className="size-4 text-muted-foreground" />,
    meta: (
      <span className="flex items-center gap-1.5">
        <span className="sr-only">{t.kinds[element.kind]}</span>
        {element.status !== 'current' && (
          <Badge variant={element.status === 'deprecated' ? 'warning' : 'default'}>
            {t.statuses[element.status]}
          </Badge>
        )}
        {element.technology && (
          <span className="max-w-32 truncate text-[12px] text-muted-foreground">
            {element.technology}
          </span>
        )}
      </span>
    ),
  }
  if (item.children.length > 0) node.children = item.children.map((child) => treeNode(child, t))
  return node
}

/** The open element's sheet: beside the tree, or in a side sheet on a phone. */
function SheetPanel({
  projectId,
  elementId,
  elements,
  onSelect,
  focusAfterDelete,
}: {
  projectId: number
  elementId: number | undefined
  elements: readonly ModelElement[]
  onSelect: (elementId: number | undefined) => void
  /** Where the focus goes once the element is deleted and its sheet closed. */
  focusAfterDelete: () => void
}) {
  const t = useT().model
  const mobile = useIsMobile()
  // On a phone the side sheet closes too: the focus moves once it has, not before.
  const deleted = React.useRef(false)
  const label = elements.find((e) => e.id === elementId)?.label ?? ''
  if (mobile)
    return (
      <Sheet
        open={elementId !== undefined}
        onOpenChange={(open) => {
          if (!open) onSelect(undefined)
        }}
      >
        <SheetContent
          className="w-full overflow-y-auto sm:max-w-xl"
          onCloseAutoFocus={(e) => {
            if (!deleted.current) return
            deleted.current = false
            e.preventDefault()
            focusAfterDelete()
          }}
        >
          <SheetHeader>
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription>{t.sheetDescription}</SheetDescription>
          </SheetHeader>
          {elementId !== undefined && (
            <div className="px-4 pb-6">
              <ElementSheet
                projectId={projectId}
                elementId={elementId}
                elements={elements}
                onSelect={onSelect}
                onDeleted={() => {
                  deleted.current = true
                  onSelect(undefined)
                }}
                renderTitle={() => null}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>
    )
  return (
    <Card className="py-4">
      <CardContent className="px-4">
        {elementId === undefined ? (
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyDescription>{t.pickOne}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ElementSheet
            projectId={projectId}
            elementId={elementId}
            elements={elements}
            onSelect={onSelect}
            onDeleted={() => {
              onSelect(undefined)
              focusAfterDelete()
            }}
          />
        )}
      </CardContent>
    </Card>
  )
}
