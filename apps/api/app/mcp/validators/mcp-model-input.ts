import { z } from 'zod'

// The arguments of the model tools (`MODEL_TOOLS`), zod shapes like `mcp-input.ts`: the MCP SDK
// validates them and publishes them to the client as JSON Schema.
const id = () => z.number().int().positive()
const key = () => z.string().trim().min(1).max(200)

export const getModelInput = {
  projectId: id().describe('A project id from list_projects.'),
  under: key()
    .optional()
    .describe(
      'The key of an element, to read only it and what it holds (its containers, their components). Leave out for the whole model.',
    ),
}

export const getElementInput = {
  projectId: id().describe('A project id from list_projects.'),
  key: key().describe('The key of an element, as get_model lists it (the id its views use).'),
}
