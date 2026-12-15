// Rules: everything AGENTS.md says, in sections that open one by one, with a search over them all.
// The owner's own rules first (lines written by hand or accepted from a model's proposals, ordered,
// edited and deleted one by one), then the ready-made rules held, pack by pack, a row each (removed
// or given their text here, chosen in the catalog).
import { BookOpenCheckIcon, ChevronRightIcon, SearchXIcon } from 'lucide-react'
import * as React from 'react'
import { z } from 'zod'

import { AddRuleMenu } from '@/agent-configs/add-rule-menu'
import { HeldRuleItem } from '@/agent-configs/held-rule-item'
import { OwnRules } from '@/agent-configs/own-rules'
import { RuleText } from '@/agent-configs/rule-text'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { useAppForm } from '@/components/ui/form'
import { SearchInput } from '@/components/ui/input-group'
import { toast } from '@/components/ui/sonner'
import {
  type AgentConfig,
  type AgentRule,
  RULE_TEXT_MAX_LENGTH,
  type RulePack,
  RULES_MAX,
  useCreateRule,
  useUpdateRule,
} from '@/lib/agent-configs'
import { getErrorMessage } from '@/lib/client'
import { useLocale, useT } from '@/lib/locale'
import {
  fold,
  heldByPack,
  isApplied,
  matchesTerms,
  searchHeldRule,
  searchTerms,
} from '@/lib/ready-rules'

/** What the rule dialog opens with: a rule to edit, or the fields of a new one. */
type RuleDraft = { rule: AgentRule } | { section: string; text: string }

/** The accordion's id of the owner's own rules; the others are the packs'. */
const OWN = 'own-rules'

/** What the search finds, and which sections are open: every one that has a match, while it runs. */
function useRulesView(config: AgentConfig, packs: RulePack[]) {
  const { locale } = useLocale()
  const [query, setQuery] = React.useState('')
  const [opened, setOpened] = React.useState<string[]>([])
  // A search opens every section it finds something in: the ones closed again since it was typed.
  const [closed, setClosed] = React.useState<string[]>([])

  const terms = searchTerms(query)
  const searching = terms.length > 0
  const search = (next: string) => {
    setQuery(next)
    setClosed([])
  }

  const own = config.rules.filter((rule) =>
    matchesTerms(fold(`${rule.section}\n${rule.text}`), terms),
  )
  const heldPacks = heldByPack(packs, config.readyRules)
    .map(({ pack, rows }) => ({
      pack,
      rows: rows
        .map((row) => ({ row, ...searchHeldRule(row, terms, locale) }))
        .filter(({ matches }) => matches),
    }))
    .filter(({ rows }) => rows.length > 0)
  const ids = [
    ...(!searching || own.length > 0 ? [OWN] : []),
    ...heldPacks.map(({ pack }) => pack.id),
  ]
  const found = heldPacks.reduce((count, { rows }) => count + rows.length, own.length)

  return {
    query,
    search,
    terms,
    searching,
    own,
    heldPacks,
    ids,
    found,
    opened: searching ? ids.filter((id) => !closed.includes(id)) : opened,
    setOpened: (next: string[]) => {
      if (searching) setClosed(ids.filter((id) => !next.includes(id)))
      else setOpened(next)
    },
    /** Shows the owner's own rules: one was just written. */
    showOwn: () => {
      search('')
      setOpened((current) => [...current.filter((id) => id !== OWN), OWN])
    },
  }
}

export function AgentConfigRules({
  configId,
  config,
  packs,
  onBrowse,
}: {
  configId: number
  config: AgentConfig
  packs: RulePack[]
  /** Opens the catalog, on one group when its slot is given. */
  onBrowse: (slot?: string) => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const [draft, setDraft] = React.useState<RuleDraft | null>(null)
  const searchId = React.useId()
  const browseRef = React.useRef<HTMLButtonElement>(null)
  const ownRef = React.useRef<HTMLButtonElement>(null)
  const full = config.rules.length >= RULES_MAX

  const view = useRulesView(config, packs)
  const { query, search, terms, searching, own, heldPacks, ids } = view

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t.agents.rulesTitle}</CardTitle>
        <CardDescription>{t.agents.rulesHint}</CardDescription>
        <CardAction className="flex flex-wrap justify-end gap-2 max-sm:col-span-2 max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-start">
          <Button
            ref={browseRef}
            variant="secondary"
            size="sm"
            onClick={() => {
              onBrowse()
            }}
          >
            <BookOpenCheckIcon /> {t.agents.ready.browse}
          </Button>
          <AddRuleMenu
            configId={configId}
            config={config}
            packs={packs}
            full={full}
            onWrite={() => {
              setDraft({
                // `Project` holds the project's context; a new rule rarely belongs there.
                section:
                  config.ruleSections.find((section) => section !== 'Project') ??
                  config.ruleSections.at(0) ??
                  '',
                text: '',
              })
            }}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {config.readyRules.length + config.rules.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <SearchInput
              id={searchId}
              className="min-w-0 flex-1 basis-56"
              aria-label={t.agents.ready.searchHeld}
              placeholder={t.agents.ready.searchHeld}
              value={query}
              onValueChange={search}
            />
            <p role="status" className="m-0 text-[13px] text-muted-foreground">
              {searching
                ? t.agents.ready.rules(view.found)
                : t.agents.ready.heldCount(config.readyRules.length, config.rules.length)}
            </p>
          </div>
        )}
        {ids.length > 0 ? (
          <Accordion type="multiple" value={view.opened} onValueChange={view.setOpened}>
            {ids.includes(OWN) && (
              <RulesSection id={OWN} title={t.agents.ownTitle} count={own.length} ref={ownRef}>
                <OwnRules
                  configId={configId}
                  config={config}
                  found={own}
                  terms={terms}
                  onEdit={(rule) => {
                    setDraft({ rule })
                  }}
                  onDeleted={() => (ownRef.current ?? browseRef.current)?.focus()}
                />
              </RulesSection>
            )}
            {heldPacks.map(({ pack, rows }) => (
              <RulesSection
                key={pack.id}
                id={pack.id}
                title={pack.title[locale]}
                count={rows.length}
              >
                {/* `contain`: the one-line texts never widen the page. */}
                <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0 contain-inline-size">
                  {rows.map(({ row, inLines }) => (
                    <HeldRuleItem
                      key={`${row.group.slot}:${row.rule.id}`}
                      configId={configId}
                      row={row}
                      terms={terms}
                      inLines={inLines}
                      onBrowse={onBrowse}
                      onLastRemoved={() => browseRef.current?.focus()}
                    />
                  ))}
                </ul>
              </RulesSection>
            ))}
          </Accordion>
        ) : (
          <NoMatch
            query={query.trim()}
            onClear={() => {
              search('')
              document.getElementById(searchId)?.focus()
            }}
          />
        )}
        {config.readyRules.length === 0 && !searching && (
          <NoReadyRules packs={packs} onBrowse={onBrowse} />
        )}
      </CardContent>
      <RuleDialog
        configId={configId}
        sections={config.ruleSections}
        draft={draft}
        onClose={() => {
          setDraft(null)
        }}
        onCreated={view.showOwn}
      />
    </Card>
  )
}

function RulesSection({
  id,
  title,
  count,
  ref,
  children,
}: {
  id: string
  title: string
  count: number
  ref?: React.Ref<HTMLButtonElement>
  children: React.ReactNode
}) {
  const t = useT()
  return (
    <AccordionItem value={id}>
      <AccordionTrigger ref={ref} className="py-2.5">
        <span className="min-w-0 flex-1">{title}</span>
        <span className="shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums">
          {t.agents.ready.rules(count)}
        </span>
      </AccordionTrigger>
      <AccordionContent>{children}</AccordionContent>
    </AccordionItem>
  )
}

function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  const t = useT()
  return (
    <Empty className="border py-6">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{t.agents.ready.noMatchTitle}</EmptyTitle>
        <EmptyDescription>{t.agents.ready.noMatchSearch(query)}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="sm" onClick={onClear}>
          {t.agents.ready.clearSearch}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

/** Where to start when no ready-made rule is held: the groups that also produce a file. */
function NoReadyRules({
  packs,
  onBrowse,
}: {
  packs: RulePack[]
  onBrowse: (slot?: string) => void
}) {
  const t = useT()
  const { locale } = useLocale()
  const groups = packs.flatMap((pack) => pack.groups)
  const ruleCount = groups.reduce((count, group) => count + group.rules.length, 0)
  return (
    <Empty className="border py-6">
      <EmptyHeader className="max-w-lg">
        <EmptyMedia variant="icon">
          <BookOpenCheckIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{t.agents.ready.emptyTitle}</EmptyTitle>
        <EmptyDescription>{t.agents.ready.emptyText(ruleCount)}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-lg">
        <ul
          aria-label={t.agents.ready.startWith}
          className="m-0 flex w-full list-none flex-col divide-y divide-border-subtle overflow-hidden rounded-md border border-border p-0 text-left text-wrap"
        >
          {groups.filter(isApplied).map((group) => (
            <li key={group.slot}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-[13.5px] text-fg-secondary outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => {
                  onBrowse(group.slot)
                }}
              >
                <span className="min-w-0">
                  <RuleText text={group.label[locale].replace(/\s*:$/, '')} />
                </span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
        <Button
          variant="secondary"
          onClick={() => {
            onBrowse()
          }}
        >
          <BookOpenCheckIcon /> {t.agents.ready.browse}
        </Button>
      </EmptyContent>
    </Empty>
  )
}

function RuleDialog({
  configId,
  sections,
  draft,
  onClose,
  onCreated,
}: {
  configId: number
  sections: string[]
  draft: RuleDraft | null
  onClose: () => void
  onCreated: () => void
}) {
  const t = useT()
  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {draft && 'rule' in draft ? t.agents.editRule : t.agents.addRule}
          </DialogTitle>
          <DialogDescription>{t.agents.ruleTextHint}</DialogDescription>
        </DialogHeader>
        {draft && (
          <RuleForm
            configId={configId}
            sections={sections}
            draft={draft}
            onDone={onClose}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function RuleForm({
  configId,
  sections,
  draft,
  onDone,
  onCreated,
}: {
  configId: number
  sections: string[]
  draft: RuleDraft
  onDone: () => void
  onCreated: () => void
}) {
  const t = useT()
  const create = useCreateRule(configId)
  const update = useUpdateRule(configId)
  const rule = 'rule' in draft ? draft.rule : null
  const form = useAppForm({
    defaultValues: {
      section: rule?.section ?? ('section' in draft ? draft.section : ''),
      text: rule?.text ?? ('text' in draft ? draft.text : ''),
    },
    validators: {
      onSubmit: z.object({
        section: z.string().min(1, t.agents.ruleSectionRequired),
        text: z
          .string()
          .trim()
          .min(1, t.agents.ruleTextRequired)
          .max(RULE_TEXT_MAX_LENGTH, t.agents.textTooLong(RULE_TEXT_MAX_LENGTH)),
      }),
    },
    onSubmit: async ({ value }) => {
      const body = { section: value.section, text: value.text.trim() }
      try {
        if (rule) await update.mutateAsync({ ruleId: rule.id, ...body })
        else {
          await create.mutateAsync(body)
          onCreated()
        }
        toast.success(t.agents.ruleSaved)
        onDone()
      } catch (error) {
        toast.error(getErrorMessage(error, t.agents.failed))
      }
    },
  })

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.handleSubmit()
      }}
    >
      <form.AppForm>
        <form.AppField name="section">
          {(field) => (
            <field.SelectField
              label={t.agents.ruleSection}
              options={sections.map((section) => ({ value: section, label: section }))}
            />
          )}
        </form.AppField>
        <form.AppField name="text">
          {(field) => (
            <field.TextareaField
              label={t.agents.ruleText}
              rows={3}
              maxCount={RULE_TEXT_MAX_LENGTH}
            />
          )}
        </form.AppField>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onDone}>
            {t.agents.cancel}
          </Button>
          <form.SubmitButton>{t.agents.save}</form.SubmitButton>
        </DialogFooter>
      </form.AppForm>
    </form>
  )
}
