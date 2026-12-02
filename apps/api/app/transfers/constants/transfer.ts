/** What an export file announces, and what an import refuses to read without. */
export const TRANSFER_FORMAT = 'coreloom-uml-export'
export const TRANSFER_VERSION = 1

export const TRANSFER_LIMITS = {
  /** Largest export file an import reads. */
  uploadSize: '20mb',
  /** Projects, and architectures or agent conventions that come by themselves, in one file. */
  items: 200,
  /** Architectures in one project. */
  architecturesPerProject: 200,
  /** Views in one architecture, or kept by one milestone. */
  diagramsPerArchitecture: 200,
  /** Ready-made rules one configuration holds: more than the catalog has. */
  readyRules: 1000,
} as const

export const TRANSFER_UPLOAD_EXTENSIONS = ['json'] as const
