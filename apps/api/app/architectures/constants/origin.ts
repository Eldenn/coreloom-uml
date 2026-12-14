/**
 * Where a generated architecture comes from (`architectures.generated_from`); null for an
 * architecture someone draws. `Code`: the "Code" architecture of a project, its views built from
 * the newest map's code graph and replaced at each new map (`syncCodeArchitecture`).
 */
export const ArchitectureOrigin = {
  Code: 'code',
} as const
export type ArchitectureOrigin = (typeof ArchitectureOrigin)[keyof typeof ArchitectureOrigin]
