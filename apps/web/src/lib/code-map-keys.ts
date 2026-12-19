// The query keys of the code maps, apart from their hooks (`lib/code-maps.ts`) so that modules the
// hooks import (the architectures, through the projects) can read them too without a cycle.
export const codeMapKeys = {
  all: ['code-maps'] as const,
  list: (projectId: number) => ['code-maps', 'list', projectId] as const,
  detail: (id: number) => ['code-maps', 'detail', id] as const,
  links: (id: number, diagramId: number) =>
    ['code-maps', 'detail', id, 'links', diagramId] as const,
  processes: (id: number) => ['code-maps', 'detail', id, 'processes'] as const,
  suggestions: (id: number) => ['code-maps', 'detail', id, 'suggestions'] as const,
  /** Every conformance read: they change with the links and with the project's maps. */
  conformance: ['code-maps', 'conformance'] as const,
}
