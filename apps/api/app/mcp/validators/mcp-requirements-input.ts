import { CODE_MAP_LIMITS, isRepoPath } from '@coreloom-uml/codemap'
import { z } from 'zod'
import { MCP_REQUIREMENT_PATHS_MAX } from '#app/mcp/constants/mcp'

// The arguments of the requirement tools (`REQUIREMENT_TOOLS`) and of `list_processes`, zod
// shapes like `mcp-input.ts`: the MCP SDK validates them and publishes them to the client as JSON
// Schema.
const id = () => z.number().int().positive()

/** A path of the repository, a file or a folder (a trailing slash is allowed for a folder). */
const repositoryPath = z
  .string()
  .trim()
  .min(1)
  .max(CODE_MAP_LIMITS.path + 1)
  .refine((path) => isRepoPath(path.endsWith('/') ? path.slice(0, -1) : path), {
    message: 'A path relative to the repository root, with no "..", "." or leading slash',
  })

export const listRequirementStatusInput = {
  projectId: id().describe('A project id from list_projects.'),
}

export const requirementsForPathsInput = {
  projectId: id().describe('A project id from list_projects.'),
  paths: z
    .array(repositoryPath)
    .min(1)
    .max(MCP_REQUIREMENT_PATHS_MAX)
    .describe(
      'Files or folders of the repository, relative to its root (apps/api/app/projects/ or apps/api/start/routes.ts): the ones you are about to change.',
    ),
}

export const listProcessesInput = {
  projectId: id().describe('A project id from list_projects.'),
  module: z
    .string()
    .trim()
    .min(1)
    .max(CODE_MAP_LIMITS.key)
    .optional()
    .describe(
      'The key of a module (as this tool lists it), to read its processes only. Leave out for every module.',
    ),
}
