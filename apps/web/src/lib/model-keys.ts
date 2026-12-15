// The query keys of a project's architecture model, apart from its hooks (`lib/model.ts`) so the
// architectures' hooks can read them too: a save of a linked view changes what the model shows.
export const modelKeys = {
  all: ['model'] as const,
  project: (projectId: number) => ['model', projectId] as const,
  model: (projectId: number) => ['model', projectId, 'whole'] as const,
  element: (projectId: number, elementId: number) =>
    ['model', projectId, 'element', elementId] as const,
  elementImpact: (projectId: number, elementId: number) =>
    ['model', projectId, 'element-impact', elementId] as const,
  relationImpact: (projectId: number, relationId: number) =>
    ['model', projectId, 'relation-impact', relationId] as const,
  /** Under the project's key: every write of the model reads the analysis again too. */
  adoption: (projectId: number) => ['model', projectId, 'adoption'] as const,
}
