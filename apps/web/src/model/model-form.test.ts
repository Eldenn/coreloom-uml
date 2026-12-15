import { describe, expect, it } from 'vitest'

import {
  createElementBody,
  createRelationBody,
  elementFormSchema,
  elementValues,
  type FormElement,
  keyTaken,
  NONE,
  relationFormSchema,
  suggestKey,
  updateElementBody,
} from '@/model/model-form'

const messages = {
  labelRequired: 'label required',
  keyInvalid: 'key invalid',
  keyTaken: 'key taken',
  tooLong: 'too long',
  linksInvalid: 'links invalid',
  tagsInvalid: 'tags invalid',
}

const api: FormElement = {
  id: 2,
  key: 'api',
  kind: 'container',
  parentId: 1,
  label: 'API',
  description: null,
  technology: 'AdonisJS',
  external: false,
  shape: null,
  status: 'current',
  owner: null,
  tags: ['core'],
  links: [{ label: 'Repository', url: 'https://example.com/api' }, { url: 'https://example.com' }],
}

describe('suggestKey', () => {
  it('makes a key from a label', () => {
    expect(suggestKey('Payments API', [])).toBe('payments_api')
    expect(suggestKey('  Système de paie ', [])).toBe('systeme_de_paie')
    expect(suggestKey('2FA service', [])).toBe('_2fa_service')
    expect(suggestKey('!!!', [])).toBe('')
  })

  it('takes the next free key, whatever the case of those taken', () => {
    expect(suggestKey('API', ['API'])).toBe('api2')
    expect(suggestKey('API', ['api', 'api2'])).toBe('api3')
  })

  it('never suggests a reserved word as is', () => {
    expect(suggestKey('Title', [])).not.toBe('title')
  })
})

describe('element bodies', () => {
  it('round-trips an element through the form', () => {
    const values = elementValues(api)
    expect(values.parent).toBe('1')
    expect(values.shape).toBe(NONE)
    expect(values.links).toEqual([
      { key: 'Repository', value: 'https://example.com/api' },
      { key: '', value: 'https://example.com' },
    ])
    expect(updateElementBody(values)).toEqual({
      parentId: 1,
      label: 'API',
      description: null,
      technology: 'AdonisJS',
      status: 'current',
      external: false,
      shape: null,
      owner: null,
      tags: ['core'],
      links: [
        { label: 'Repository', url: 'https://example.com/api' },
        { url: 'https://example.com' },
      ],
    })
  })

  it('creates with the suggested key when none is typed, and trims what is typed', () => {
    const values = { ...elementValues(undefined, 'container'), label: ' Payments ', owner: '  ' }
    const body = createElementBody(values, ['payments'])
    expect(body.key).toBe('payments2')
    expect(body.kind).toBe('container')
    expect(body.label).toBe('Payments')
    expect(body.owner).toBeNull()
    expect(body.parentId).toBeNull()
    expect(createElementBody({ ...values, key: ' pay ' }, []).key).toBe('pay')
  })

  it('leaves out an empty link row', () => {
    const values = { ...elementValues(api), links: [{ key: '', value: '' }] }
    expect(updateElementBody(values).links).toEqual([])
  })
})

describe('elementFormSchema', () => {
  const schema = elementFormSchema(messages, ['api'])
  const errors = (values: object) =>
    schema.safeParse({ ...elementValues(), ...values }).error?.issues.map((i) => i.message) ?? []

  it('accepts a new element with a label and no key', () => {
    expect(errors({ label: 'Shop' })).toEqual([])
  })

  it('refuses an empty label, a bad key and a key taken in another case', () => {
    expect(errors({ label: '  ' })).toEqual(['label required'])
    expect(errors({ label: 'Shop', key: '1shop' })).toEqual(['key invalid'])
    expect(errors({ label: 'Shop', key: 'API' })).toEqual(['key taken'])
  })

  it('checks the model limits and the links', () => {
    expect(errors({ label: 'x'.repeat(201) })).toEqual(['too long'])
    expect(errors({ label: 'Shop', links: [{ key: 'Docs', value: 'ftp://example.com' }] })).toEqual(
      ['links invalid'],
    )
  })

  it('never checks the key of an element being changed', () => {
    const edit = elementFormSchema(messages)
    expect(edit.safeParse({ ...elementValues(api), key: 'api' }).success).toBe(true)
  })

  it('knows when a key is taken', () => {
    expect(keyTaken('Api', ['api'])).toBe(true)
    expect(keyTaken('apis', ['api'])).toBe(false)
  })
})

describe('relations', () => {
  it('turns the direction into the relation ends', () => {
    const values = {
      direction: 'incoming' as const,
      other: '5',
      label: ' uses ',
      technology: '',
      interaction: NONE,
    }
    expect(createRelationBody(2, values)).toEqual({
      fromId: 5,
      toId: 2,
      label: 'uses',
      technology: null,
      interaction: null,
    })
    expect(
      createRelationBody(2, { ...values, direction: 'outgoing', interaction: 'async' }),
    ).toMatchObject({
      fromId: 2,
      toId: 5,
      interaction: 'async',
    })
  })

  it('needs the other end', () => {
    const schema = relationFormSchema({ otherRequired: 'pick one', tooLong: 'too long' })
    const result = schema.safeParse({
      direction: 'outgoing',
      other: '',
      label: '',
      technology: '',
      interaction: NONE,
    })
    expect(result.error?.issues.map((i) => i.message)).toEqual(['pick one'])
  })
})
