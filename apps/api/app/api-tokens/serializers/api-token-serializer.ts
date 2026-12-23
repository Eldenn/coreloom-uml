import { API_TOKEN_PREFIX } from '#app/api-tokens/constants/api-token'
import type ApiToken from '#app/api-tokens/models/api-token'
import type { ApiTokenOutput } from '#app/api-tokens/validators/api-tokens-output'

/** A `github` key needs its `githubAgentKey` loaded, with its project. */
export function serializeApiToken(token: ApiToken): ApiTokenOutput {
  const bound = token.githubAgentKey
  return {
    id: token.id,
    name: token.name ?? '',
    prefix: API_TOKEN_PREFIX,
    hint: token.hint ?? '',
    abilities: token.abilities,
    createdAt: token.createdAt.toISO() ?? '',
    lastUsedAt: token.lastUsedAt?.toISO() ?? null,
    expiresAt: token.expiresAt?.toISO() ?? null,
    github: bound
      ? {
          project: { id: bound.project.id, name: bound.project.name },
          repository: { owner: bound.repositoryOwner, name: bound.repositoryName },
        }
      : null,
  }
}
