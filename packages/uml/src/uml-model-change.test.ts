import { describe, expect, it } from 'vitest'
import {
  AGENT_MODEL_CHANGE_OPS,
  type ArchitectureModel,
  agentModelChangeSchema,
  applyChange,
  type C4Diagram,
  changeFingerprint,
  isNoOpChange,
  MODEL_CHANGE_LIMITS,
  MODEL_CHANGE_OPS,
  type ModelChange,
  type ModelChangeInput,
  type ModelElement,
  modelChangeBatchSchema,
  modelChangeSchema,
  type UmlSpec,
} from './index.ts'

const element = (
  key: string,
  kind: ModelElement['kind'],
  extra: Partial<ModelElement> = {},
): ModelElement => ({ key, kind, label: key, status: 'current', tags: [], links: [], ...extra })

const SHOP: ArchitectureModel = {
  elements: [
    element('shop', 'system'),
    element('api', 'container', { parentKey: 'shop', technology: 'AdonisJS' }),
    element('stripe', 'system', { external: true, label: 'Stripe' }),
  ],
  relations: [{ fromKey: 'api', toKey: 'stripe', label: 'Charges', technology: 'HTTPS' }],
}

const parse = (input: ModelChangeInput): ModelChange => modelChangeSchema.parse(input)

const deepFrozen = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFrozen(inner)
    Object.freeze(value)
  }
  return value
}

describe('modelChangeSchema', () => {
  it('reads every operation, with a relation label of "" when none is sent', () => {
    const changes: ModelChangeInput[] = [
      { op: 'create_element', key: 'payments', kind: 'component', parentKey: 'api', label: 'Pay' },
      { op: 'update_element', key: 'api', description: null, parentKey: null },
      { op: 'deprecate_element', key: 'api' },
      { op: 'create_relation', fromKey: 'payments', toKey: 'stripe' },
      {
        op: 'update_relation',
        fromKey: 'api',
        toKey: 'stripe',
        label: 'Charges',
        technology: 'gRPC',
      },
      { op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Charges' },
      { op: 'add_to_view', viewId: 12, key: 'payments' },
      { op: 'remove_from_view', viewId: 12, key: 'api' },
      {
        op: 'link_code',
        key: 'payments',
        codeKeyPattern: 'domain:apps/api/app/payments',
        match: 'exact',
      },
    ]
    const parsed = changes.map(parse)
    expect(parsed.map((c) => c.op)).toEqual([...MODEL_CHANGE_OPS])
    expect(parsed[3]).toMatchObject({ label: '' })
  })

  it('has no operation that deletes an element', () => {
    expect(MODEL_CHANGE_OPS).not.toContain('delete_element')
    expect(modelChangeSchema.safeParse({ op: 'delete_element', key: 'api' }).success).toBe(false)
  })

  it('has no field that changes a key, a kind or a relation label', () => {
    const rename = { op: 'update_element', key: 'api', newKey: 'backend' }
    const rekind = { op: 'update_element', key: 'api', kind: 'system' }
    const relabel = { op: 'update_relation', fromKey: 'api', toKey: 'stripe', newLabel: 'Pays' }
    expect(modelChangeSchema.safeParse(rename).success).toBe(false)
    expect(modelChangeSchema.safeParse(rekind).success).toBe(false)
    expect(modelChangeSchema.safeParse(relabel).success).toBe(false)
  })

  it('refuses a relation label with spaces at its start or end', () => {
    for (const label of ['calls ', ' calls', '\tcalls'])
      for (const op of ['create_relation', 'remove_relation'])
        expect(modelChangeSchema.safeParse({ op, fromKey: 'a', toKey: 'b', label }).success).toBe(
          false,
        )
    expect(
      modelChangeSchema.safeParse({
        op: 'create_relation',
        fromKey: 'a',
        toKey: 'b',
        label: 'Calls it',
      }).success,
    ).toBe(true)
  })

  it('bounds the integers at the size of a database integer', () => {
    const max = MODEL_CHANGE_LIMITS.integer
    expect(max).toBe(2_147_483_647)
    const view = (viewId: number) => ({ op: 'add_to_view', viewId, key: 'api' })
    expect(modelChangeSchema.safeParse(view(max)).success).toBe(true)
    expect(modelChangeSchema.safeParse(view(max + 1)).success).toBe(false)
    expect(modelChangeSchema.safeParse(view(9e15)).success).toBe(false)
    const line = (line: number) => ({
      op: 'deprecate_element',
      key: 'api',
      evidence: [{ path: 'a.ts', line }],
    })
    expect(modelChangeSchema.safeParse(line(max)).success).toBe(true)
    expect(modelChangeSchema.safeParse(line(max + 1)).success).toBe(false)
  })

  describe('free texts', () => {
    const create = (fields: Record<string, string>) => ({
      op: 'create_element',
      key: 'p',
      kind: 'system',
      label: 'P',
      ...fields,
    })

    it('refuses a NUL, a lone surrogate or a bidirectional control in any text', () => {
      const bad = [
        'a\u0000b',
        'a\uD800b',
        'a\uDC00',
        'a\u202Eb',
        'a\u2066b',
        'a\u202Ab',
        'a\u200Eb',
        'a\u200Fb',
        'a\u061Cb',
        'a\u0085b',
        'a\u0080b',
        'a\u009Fb',
      ]
      for (const text of bad)
        for (const field of ['label', 'description', 'technology', 'rationale'])
          expect(
            modelChangeSchema.safeParse(create({ [field]: text })).success,
            `${field} ${JSON.stringify(text)}`,
          ).toBe(false)
    })

    it('refuses a line or paragraph separator in a one-line text, not in a paragraph', () => {
      for (const separator of ['\u2028', '\u2029']) {
        for (const field of ['label', 'technology'])
          expect(
            modelChangeSchema.safeParse(create({ [field]: `a${separator}b` })).success,
            field,
          ).toBe(false)
        const path = {
          op: 'deprecate_element',
          key: 'api',
          evidence: [{ path: `a${separator}b.ts` }],
        }
        expect(modelChangeSchema.safeParse(path).success).toBe(false)
        expect(modelChangeSchema.safeParse(create({ description: `a${separator}b` })).success).toBe(
          true,
        )
      }
    })

    it('keeps line breaks in a description and a rationale, not in a label or a technology', () => {
      expect(
        modelChangeSchema.safeParse(create({ description: 'One.\nTwo.\r\n\tThree.' })).success,
      ).toBe(true)
      expect(modelChangeSchema.safeParse(create({ rationale: 'One.\nTwo.' })).success).toBe(true)
      expect(modelChangeSchema.safeParse(create({ label: 'One\nTwo' })).success).toBe(false)
      expect(modelChangeSchema.safeParse(create({ technology: 'Go\u0007' })).success).toBe(false)
      expect(modelChangeSchema.safeParse(create({ description: 'Bell\u0007' })).success).toBe(false)
    })

    it('takes a well-formed pair and right-to-left text', () => {
      expect(
        modelChangeSchema.safeParse(create({ label: 'Paiements 💳', description: 'مدفوعات' }))
          .success,
      ).toBe(true)
    })

    it('refuses the same characters in a relation label, a code key and a code pattern', () => {
      const relation = { op: 'create_relation', fromKey: 'a', toKey: 'b', label: 'a\u0000b' }
      const pattern = { op: 'link_code', key: 'api', codeKeyPattern: 'app:\u202Ex', match: 'exact' }
      const codeKey = {
        op: 'deprecate_element',
        key: 'api',
        evidence: [{ path: 'a.ts', codeKey: 'a\nb' }],
      }
      for (const input of [relation, pattern, codeKey])
        expect(modelChangeSchema.safeParse(input).success).toBe(false)
    })
  })

  it('never lets a change deprecate through a creation or an update', () => {
    const create = {
      op: 'create_element',
      key: 'x',
      kind: 'system',
      label: 'X',
      status: 'deprecated',
    }
    const update = { op: 'update_element', key: 'api', status: 'deprecated' }
    expect(modelChangeSchema.safeParse(create).success).toBe(false)
    expect(modelChangeSchema.safeParse(update).success).toBe(false)
  })

  it('refuses an update that changes nothing', () => {
    expect(modelChangeSchema.safeParse({ op: 'update_element', key: 'api' }).success).toBe(false)
    const relation = { op: 'update_relation', fromKey: 'api', toKey: 'stripe', label: 'Charges' }
    expect(modelChangeSchema.safeParse(relation).success).toBe(false)
  })

  it('takes the bounds and the key shape of the model', () => {
    const long = 'x'.repeat(201)
    const tooLong = { op: 'create_element', key: 'p', kind: 'system', label: long }
    const badKey = { op: 'create_element', key: '1p', kind: 'system', label: 'P' }
    const reserved = { op: 'create_element', key: 'title', kind: 'system', label: 'P' }
    for (const input of [tooLong, badKey, reserved])
      expect(modelChangeSchema.safeParse(input).success).toBe(false)
  })

  it('keeps code links out of what an agent can send', () => {
    const link = { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' }
    expect(AGENT_MODEL_CHANGE_OPS).not.toContain('link_code')
    expect(modelChangeSchema.safeParse(link).success).toBe(true)
    expect(agentModelChangeSchema.safeParse(link).success).toBe(false)
    expect(agentModelChangeSchema.safeParse({ op: 'deprecate_element', key: 'api' }).success).toBe(
      true,
    )
  })

  describe('evidence', () => {
    const withPath = (path: string, line?: number) => ({
      op: 'deprecate_element',
      key: 'api',
      rationale: 'Replaced by the new service.',
      evidence: [{ path, ...(line !== undefined ? { line } : {}) }],
    })

    it('takes a normalized relative path, a positive line and a code key', () => {
      expect(
        modelChangeSchema.safeParse(withPath('apps/api/app/payments/stripe.ts', 12)).success,
      ).toBe(true)
      const codeKey = { ...withPath('apps/api'), evidence: [{ path: 'a.ts', codeKey: 'a.ts#run' }] }
      expect(modelChangeSchema.safeParse(codeKey).success).toBe(true)
    })

    it('refuses a path with .., an absolute path and one past the bound', () => {
      const refused = [
        'a\u0000b',
        'src/\u202Egnp.ts',
        'src/a\nb.ts',
        'src/a\u007f.ts',
        'src/\uD800.ts',
        'src/\u2067a.ts',
        '../secrets.txt',
        'apps/../../etc/passwd',
        '/etc/passwd',
        'C:/Windows',
        'apps\\api',
        './apps/api',
        'apps//api',
        'apps/api/',
        '',
        'a'.repeat(MODEL_CHANGE_LIMITS.evidencePath + 1),
      ]
      for (const path of refused)
        expect(modelChangeSchema.safeParse(withPath(path)).success, path).toBe(false)
      const atBound = 'a'.repeat(MODEL_CHANGE_LIMITS.evidencePath)
      expect(modelChangeSchema.safeParse(withPath(atBound)).success).toBe(true)
    })

    it('refuses a line that is not a positive integer', () => {
      for (const line of [0, -1, 1.5])
        expect(modelChangeSchema.safeParse(withPath('a.ts', line)).success, String(line)).toBe(
          false,
        )
    })

    it('refuses more than the bound of evidence and a rationale past its bound', () => {
      const many = Array.from({ length: MODEL_CHANGE_LIMITS.evidence + 1 }, () => ({
        path: 'a.ts',
      }))
      const tooMany = { op: 'deprecate_element', key: 'api', evidence: many }
      const rationale = 'r'.repeat(MODEL_CHANGE_LIMITS.rationale + 1)
      const tooLong = { op: 'deprecate_element', key: 'api', rationale }
      expect(modelChangeSchema.safeParse(tooMany).success).toBe(false)
      expect(modelChangeSchema.safeParse(tooLong).success).toBe(false)
    })
  })

  describe('modelChangeBatchSchema', () => {
    const one = { op: 'deprecate_element', key: 'api' }

    it('takes a summary and at most the bound of changes', () => {
      const batch = modelChangeBatchSchema('agent')
      expect(batch.safeParse({ summary: 'Deprecate the API', changes: [one] }).success).toBe(true)
      const many = Array.from({ length: MODEL_CHANGE_LIMITS.changesPerBatch + 1 }, () => one)
      expect(batch.safeParse({ summary: 'S', changes: many }).success).toBe(false)
      expect(batch.safeParse({ summary: 'S', changes: [] }).success).toBe(false)
      const summary = 's'.repeat(MODEL_CHANGE_LIMITS.summary + 1)
      expect(batch.safeParse({ summary, changes: [one] }).success).toBe(false)
      for (const blank of ['', '   ', '\t'])
        expect(batch.safeParse({ summary: blank, changes: [one] }).success).toBe(false)
      expect(batch.safeParse({ summary: 'a\u0000', changes: [one] }).success).toBe(false)
    })

    it('reads code links in a batch of the drift only', () => {
      const link = { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'prefix' }
      const input = { summary: 'Drift', changes: [link] }
      expect(modelChangeBatchSchema('code').safeParse(input).success).toBe(true)
      expect(modelChangeBatchSchema('agent').safeParse(input).success).toBe(false)
    })
  })
})

describe('changeFingerprint', () => {
  const create = (extra: Partial<ModelChangeInput> = {}) =>
    parse({
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'Payments',
      description: 'Takes payments.',
      technology: 'TypeScript',
      ...extra,
    } as ModelChangeInput)

  it('ignores the free texts and what an agent says to justify a change', () => {
    const base = changeFingerprint(create())
    expect(changeFingerprint(create({ description: 'Another text.' }))).toBe(base)
    expect(changeFingerprint(create({ technology: 'Go' }))).toBe(base)
    expect(changeFingerprint(create({ label: 'Payment module' }))).toBe(base)
    const justified = create({ rationale: 'New module.', evidence: [{ path: 'a.ts', line: 3 }] })
    expect(changeFingerprint(justified)).toBe(base)
  })

  it('follows the kind, the parent and the status', () => {
    const base = changeFingerprint(create())
    expect(changeFingerprint(create({ kind: 'container', parentKey: 'shop' }))).not.toBe(base)
    expect(changeFingerprint(create({ parentKey: 'web' }))).not.toBe(base)
    expect(changeFingerprint(create({ status: 'planned' }))).not.toBe(base)
    expect(changeFingerprint(create({ key: 'billing' }))).not.toBe(base)
  })

  it('names the text fields an update sends, never their values', () => {
    const update = (input: Partial<ModelChangeInput>) =>
      changeFingerprint(parse({ op: 'update_element', key: 'api', ...input } as ModelChangeInput))
    expect(update({ description: 'One text.' })).toBe(update({ description: 'Another text.' }))
    expect(update({ description: 'Takes orders.' })).not.toBe(update({ technology: 'Go' }))
    expect(update({ label: 'A', technology: 'Go' })).toBe(
      update({ technology: 'Rust', label: 'B' }),
    )
    expect(update({ description: 'x' })).not.toContain('x"')
    const relation = (technology: string | null) =>
      changeFingerprint(
        parse({
          op: 'update_relation',
          fromKey: 'api',
          toKey: 'stripe',
          label: 'Charges',
          technology,
        }),
      )
    expect(relation('HTTPS')).toBe(relation('gRPC'))
    expect(relation('HTTPS')).not.toBe(
      changeFingerprint(
        parse({
          op: 'update_relation',
          fromKey: 'api',
          toKey: 'stripe',
          label: 'Charges',
          interaction: 'sync',
        }),
      ),
    )
  })

  it('follows a relation label, but not its technology', () => {
    const relation = (label: string, technology: string) =>
      changeFingerprint(
        parse({ op: 'create_relation', fromKey: 'api', toKey: 'stripe', label, technology }),
      )
    expect(relation('Charges', 'HTTPS')).toBe(relation('Charges', 'gRPC'))
    expect(relation('Charges', 'HTTPS')).not.toBe(relation('Refunds', 'HTTPS'))
  })

  it('tells operations and their targets apart', () => {
    const fingerprints = [
      parse({ op: 'deprecate_element', key: 'api' }),
      parse({ op: 'update_element', key: 'api', description: 'x' }),
      parse({ op: 'update_element', key: 'api', parentKey: null }),
      parse({ op: 'update_element', key: 'api', parentKey: 'shop' }),
      parse({ op: 'add_to_view', viewId: 1, key: 'api' }),
      parse({ op: 'add_to_view', viewId: 2, key: 'api' }),
      parse({ op: 'remove_from_view', viewId: 1, key: 'api' }),
      parse({ op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Charges' }),
      parse({ op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' }),
      parse({ op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'prefix' }),
    ].map((change) => changeFingerprint(change))
    expect(new Set(fingerprints).size).toBe(fingerprints.length)
  })

  it('names elements through keyRef, so a key change does not move it', () => {
    const ids = new Map([
      ['api', 'e:7'],
      ['backend', 'e:7'],
    ])
    const keyRef = (key: string) => ids.get(key) ?? key
    const before = parse({
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'P',
    })
    const after = parse({
      op: 'create_element',
      key: 'payments',
      kind: 'component',
      parentKey: 'backend',
      label: 'P',
    })
    expect(changeFingerprint(before, { keyRef })).toBe(changeFingerprint(after, { keyRef }))
    expect(changeFingerprint(before)).not.toBe(changeFingerprint(after))
  })
})

describe('applyChange', () => {
  const model = deepFrozen(structuredClone(SHOP))

  it('creates an element, current unless planned, and never mutates the model', () => {
    const next = applyChange(
      model,
      parse({
        op: 'create_element',
        key: 'payments',
        kind: 'component',
        parentKey: 'api',
        label: 'Payments',
      }),
    )
    expect(next.elements.at(-1)).toEqual({
      key: 'payments',
      kind: 'component',
      parentKey: 'api',
      label: 'Payments',
      status: 'current',
      tags: [],
      links: [],
    })
    expect(model.elements).toHaveLength(3)
  })

  it('updates the fields sent, null clearing an optional one', () => {
    const next = applyChange(
      model,
      parse({
        op: 'update_element',
        key: 'api',
        parentKey: null,
        technology: null,
        label: 'Backend',
      }),
    )
    expect(next.elements.find((e) => e.key === 'api')).toEqual(
      element('api', 'container', { label: 'Backend' }),
    )
  })

  it('deprecates an element', () => {
    const next = applyChange(model, parse({ op: 'deprecate_element', key: 'stripe' }))
    expect(next.elements.find((e) => e.key === 'stripe')?.status).toBe('deprecated')
  })

  it('creates, updates and removes a relation by its ends and label', () => {
    const created = applyChange(
      model,
      parse({ op: 'create_relation', fromKey: 'shop', toKey: 'stripe', interaction: 'async' }),
    )
    expect(created.relations.at(-1)).toEqual({
      fromKey: 'shop',
      toKey: 'stripe',
      label: '',
      interaction: 'async',
    })
    const updated = applyChange(
      model,
      parse({
        op: 'update_relation',
        fromKey: 'api',
        toKey: 'stripe',
        label: 'Charges',
        technology: null,
        interaction: 'sync',
      }),
    )
    expect(updated.relations).toEqual([
      { fromKey: 'api', toKey: 'stripe', label: 'Charges', interaction: 'sync' },
    ])
    const removed = applyChange(
      model,
      parse({ op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Charges' }),
    )
    expect(removed.relations).toEqual([])
  })

  it('leaves the model as it is for a view or code operation, and for a missing target', () => {
    for (const input of [
      { op: 'add_to_view', viewId: 1, key: 'api' },
      { op: 'remove_from_view', viewId: 1, key: 'api' },
      { op: 'link_code', key: 'api', codeKeyPattern: 'app:apps/api', match: 'exact' },
      { op: 'deprecate_element', key: 'nowhere' },
      { op: 'remove_relation', fromKey: 'api', toKey: 'stripe', label: 'Refunds' },
    ] as ModelChangeInput[])
      expect(applyChange(model, parse(input))).toEqual(SHOP)
  })
})

describe('isNoOpChange', () => {
  const view: C4Diagram = {
    kind: 'c4',
    level: 'container',
    elements: [{ id: 'api', kind: 'container', label: 'api' }],
    relations: [],
  }
  const views = new Map<number, UmlSpec>([[4, view]])

  it('finds an update whose values are the model’s', () => {
    expect(
      isNoOpChange(SHOP, parse({ op: 'update_element', key: 'api', technology: 'AdonisJS' })),
    ).toBe(true)
    expect(
      isNoOpChange(SHOP, parse({ op: 'update_element', key: 'stripe', description: null })),
    ).toBe(true)
    expect(isNoOpChange(SHOP, parse({ op: 'update_element', key: 'api', shape: null }))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ op: 'update_element', key: 'api', shape: 'box' }))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ op: 'update_element', key: 'api', shape: 'queue' }))).toBe(
      false,
    )
    expect(isNoOpChange(SHOP, parse({ op: 'update_element', key: 'api', technology: 'Go' }))).toBe(
      false,
    )
    expect(isNoOpChange(SHOP, parse({ op: 'update_element', key: 'nowhere', label: 'x' }))).toBe(
      false,
    )
    const relation = {
      op: 'update_relation',
      fromKey: 'api',
      toKey: 'stripe',
      label: 'Charges',
    } as const
    expect(isNoOpChange(SHOP, parse({ ...relation, technology: 'HTTPS' }))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ ...relation, interaction: 'sync' }))).toBe(false)
  })

  it('finds a creation of what the model already holds the same way', () => {
    const stripe = { op: 'create_element', key: 'stripe', kind: 'system', label: 'Stripe' } as const
    expect(isNoOpChange(SHOP, parse({ ...stripe, external: true }))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ ...stripe, external: false }))).toBe(false)
    expect(isNoOpChange(SHOP, parse({ ...stripe, kind: 'container' }))).toBe(false)
    const relation = {
      op: 'create_relation',
      fromKey: 'api',
      toKey: 'stripe',
      label: 'Charges',
    } as const
    expect(isNoOpChange(SHOP, parse(relation))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ ...relation, technology: 'gRPC' }))).toBe(false)
  })

  it('finds a deprecation of an element already deprecated', () => {
    const model = applyChange(SHOP, parse({ op: 'deprecate_element', key: 'api' }))
    expect(isNoOpChange(model, parse({ op: 'deprecate_element', key: 'api' }))).toBe(true)
    expect(isNoOpChange(SHOP, parse({ op: 'deprecate_element', key: 'api' }))).toBe(false)
  })

  it('finds a view operation the view already reflects, when given the views', () => {
    expect(isNoOpChange(SHOP, parse({ op: 'add_to_view', viewId: 4, key: 'api' }), views)).toBe(
      true,
    )
    expect(isNoOpChange(SHOP, parse({ op: 'add_to_view', viewId: 4, key: 'api' }))).toBe(false)
    expect(
      isNoOpChange(SHOP, parse({ op: 'remove_from_view', viewId: 4, key: 'shop' }), views),
    ).toBe(true)
    expect(
      isNoOpChange(SHOP, parse({ op: 'remove_from_view', viewId: 4, key: 'api' }), views),
    ).toBe(false)
  })

  it('never calls a removal of a relation or a code link a no-op', () => {
    const missing = { op: 'remove_relation', fromKey: 'api', toKey: 'shop', label: '' } as const
    expect(isNoOpChange(SHOP, parse(missing))).toBe(false)
    const link = {
      op: 'link_code',
      key: 'api',
      codeKeyPattern: 'app:apps/api',
      match: 'exact',
    } as const
    expect(isNoOpChange(SHOP, parse(link))).toBe(false)
  })
})
