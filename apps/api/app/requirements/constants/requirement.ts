/**
 * What a requirement is about: a behaviour the product must have (`functional`, served by code),
 * or a quality or a constraint its architecture must hold (served by decisions).
 */
export const RequirementCategory = {
  Functional: 'functional',
  Performance: 'performance',
  Availability: 'availability',
  Security: 'security',
  Cost: 'cost',
  Evolvability: 'evolvability',
  Constraint: 'constraint',
} as const
export type RequirementCategory = (typeof RequirementCategory)[keyof typeof RequirementCategory]
export const REQUIREMENT_CATEGORIES = Object.values(RequirementCategory)

export const RequirementPriority = { Must: 'must', Should: 'should' } as const
export type RequirementPriority = (typeof RequirementPriority)[keyof typeof RequirementPriority]
export const REQUIREMENT_PRIORITIES = Object.values(RequirementPriority)

export const REQUIREMENT_LIMITS = {
  statementLength: 500,
  measureLength: 300,
  /** A project holds at most this many. */
  perProject: 500,
} as const

/** What each category means, as the model that reads a document is told. */
export const REQUIREMENT_CATEGORY_MEANINGS = {
  functional:
    'a behaviour the product must have: what it does, a business rule, a limit or a quota, who may do what',
  performance: 'how fast or how much: response times, throughput, sizes',
  availability: 'staying up and recovering: uptime, failover, backups',
  security: 'protection of data and access: authentication, encryption, privacy',
  cost: 'what running or building it may cost',
  evolvability: 'how easily it can change or grow: modularity, extensibility',
  constraint: 'an imposed choice: a technology, a platform, a standard, a regulation, a deadline',
} as const satisfies Record<RequirementCategory, string>

/** When each priority applies, as the model that reads a document is told. */
export const REQUIREMENT_PRIORITY_MEANINGS = {
  must: 'the document makes it mandatory (must, shall, required, never, always)',
  should: 'the document makes it desirable but not mandatory (should, may, ideally)',
} as const satisfies Record<RequirementPriority, string>
