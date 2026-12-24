// Settings: the account's design work out as one file, and such a file back in. The same picker
// serves both ways: it lists what a file holds and keeps the items ticked.
import { DownloadIcon, UploadIcon } from 'lucide-react'
import { useState } from 'react'

import { SettingsSection } from '@/components/settings-section'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FileUpload } from '@/components/ui/file-upload'
import { toast } from '@/components/ui/sonner'
import { Spinner } from '@/components/ui/spinner'
import { getErrorMessage } from '@/lib/client'
import { downloadText } from '@/lib/download'
import { useT } from '@/lib/locale'
import {
  type Bundle,
  BUNDLE_KINDS,
  type BundleKind,
  followedConfigs,
  pickAll,
  pickBundle,
  type Picked,
  readBundleFile,
  TRANSFER_MAX_BYTES,
  useExportBundle,
  useImportBundle,
} from '@/lib/transfers'

interface Open {
  mode: 'export' | 'import'
  bundle: Bundle
  picked: Picked
}

export function ImportExportSection() {
  const t = useT()
  const exportBundle = useExportBundle()
  const importBundle = useImportBundle()
  const [open, setOpen] = useState<Open | null>(null)

  const show = (mode: Open['mode'], bundle: Bundle) =>
    setOpen({ mode, bundle, picked: pickAll(bundle) })

  const startExport = async () => {
    try {
      const bundle = await exportBundle.mutateAsync()
      if (BUNDLE_KINDS.every((kind) => bundle[kind].length === 0)) toast.info(t.transfers.empty)
      else show('export', bundle)
    } catch (error) {
      toast.error(getErrorMessage(error, t.transfers.exportFailed))
    }
  }

  const chooseFile = async (files: File[]) => {
    const file = files.at(0)
    if (!file) return
    const bundle = await readBundleFile(file)
    if (bundle) show('import', bundle)
    else toast.error(t.transfers.unreadable)
  }

  const submit = async ({ mode, bundle, picked }: Open) => {
    const kept = pickBundle(bundle, picked)
    if (mode === 'export') {
      const day = bundle.exportedAt.slice(0, 10)
      downloadText(`coreloom-uml-export-${day}.json`, JSON.stringify(kept), 'application/json')
      setOpen(null)
      return
    }
    try {
      const done = await importBundle.mutateAsync(kept)
      setOpen(null)
      toast.success(t.transfers.imported(done))
      const {
        skills,
        designRecords,
        roles,
        teams,
        workflows,
        workflowTemplates,
        model,
        codeLinks,
      } = done.skipped
      if (skills.length) toast.warning(t.transfers.skippedSkills(skills))
      if (designRecords) toast.warning(t.transfers.skippedRecords(designRecords))
      if (roles) toast.warning(t.transfers.skippedRoles(roles))
      if (teams) toast.warning(t.transfers.skippedTeams(teams))
      if (workflows) toast.warning(t.transfers.skippedWorkflows(workflows))
      if (workflowTemplates) toast.warning(t.transfers.skippedTemplates(workflowTemplates))
      if (model) toast.warning(t.transfers.skippedModel(model))
      if (codeLinks) toast.warning(t.transfers.skippedCodeLinks(codeLinks))
    } catch (error) {
      toast.error(getErrorMessage(error, t.transfers.importFailed))
    }
  }

  return (
    <SettingsSection title={t.transfers.title} description={t.transfers.description}>
      {open ? (
        <Picker
          open={open}
          pending={importBundle.isPending}
          onPick={(picked) => setOpen({ ...open, picked })}
          onCancel={() => setOpen(null)}
          onSubmit={() => void submit(open)}
        />
      ) : (
        <>
          <Button
            variant="secondary"
            className="w-fit"
            disabled={exportBundle.isPending}
            onClick={() => void startExport()}
          >
            {exportBundle.isPending ? <Spinner /> : <DownloadIcon />}
            {exportBundle.isPending ? t.transfers.exporting : t.transfers.export}
          </Button>
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm font-medium text-foreground">{t.transfers.import}</p>
            <FileUpload
              value={[]}
              onValueChange={(files) => void chooseFile(files)}
              accept=".json"
              multiple={false}
              maxSize={TRANSFER_MAX_BYTES}
            />
          </div>
        </>
      )}
    </SettingsSection>
  )
}

function Picker({
  open: { mode, bundle, picked },
  pending,
  onPick,
  onCancel,
  onSubmit,
}: {
  open: Open
  pending: boolean
  onPick: (picked: Picked) => void
  onCancel: () => void
  onSubmit: () => void
}) {
  const t = useT()
  const none = BUNDLE_KINDS.every((kind) => !picked[kind].some(Boolean))
  const everything = BUNDLE_KINDS.every((kind) => picked[kind].every(Boolean))
  // The conventions a kept project follows come with it.
  const followed = followedConfigs(bundle, picked)
  const comes = (kind: BundleKind, at: number) => kind === 'agentConfigs' && followed[at]
  const toggle = (kind: BundleKind, index: number, checked: boolean) =>
    onPick({ ...picked, [kind]: picked[kind].map((item, at) => (at === index ? checked : item)) })

  // The lists of a file have no id: an item is its place in its list.
  const rows: Record<BundleKind, { at: number; name: string; detail?: string }[]> = {
    projects: bundle.projects.map((project, at) => ({
      at,
      name: project.name,
      detail: t.transfers.projectDetail(
        project.architectures.length,
        project.requirements.length + project.decisions.length,
        (project.agentConfigRef ?? project.agentConfig ?? null) !== null,
      ),
    })),
    architectures: bundle.architectures.map((architecture, at) => ({
      at,
      name: architecture.title,
      detail: t.transfers.views(architecture.diagrams.length),
    })),
    agentConfigs: bundle.agentConfigs.map((config, at) => ({ at, name: config.name })),
    workflowTemplates: bundle.workflowTemplates.map(({ name }, at) => ({ at, name })),
  }

  const icon = mode === 'export' ? <DownloadIcon /> : <UploadIcon />
  const label = mode === 'export' ? t.transfers.download : t.transfers.importSubmit

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <p className="m-0 text-sm font-medium text-foreground">
          {mode === 'export' ? t.transfers.pickExport : t.transfers.pickImport}
        </p>
        {mode === 'import' && (
          <p className="m-0 text-[13px] text-muted-foreground">{t.transfers.importHint}</p>
        )}
      </div>
      <label className="flex w-fit items-center gap-2 text-sm text-foreground">
        <Checkbox
          checked={everything}
          onCheckedChange={(checked) => onPick(pickAll(bundle, checked === true))}
        />
        {t.transfers.all}
      </label>
      {BUNDLE_KINDS.filter((kind) => rows[kind].length > 0).map((kind) => (
        <fieldset key={kind} className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-2 p-0 text-[13px] font-medium text-muted-foreground">
            {t.transfers[kind]}
          </legend>
          {rows[kind].map((row) => (
            <label key={row.at} className="flex w-fit items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={comes(kind, row.at) || picked[kind][row.at]}
                disabled={comes(kind, row.at)}
                onCheckedChange={(checked) => toggle(kind, row.at, checked === true)}
              />
              <span>{row.name}</span>
              {row.detail ? <span className="text-muted-foreground">{row.detail}</span> : null}
            </label>
          ))}
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button disabled={none || pending} onClick={onSubmit}>
          {pending ? <Spinner /> : icon}
          {pending ? t.transfers.importing : label}
        </Button>
        <Button variant="ghost" disabled={pending} onClick={onCancel}>
          {t.transfers.cancel}
        </Button>
      </div>
    </div>
  )
}
