import type { HttpContext } from '@adonisjs/core/http'
import { FeatureFlagKey } from '@coreloom-uml/feature-flags'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { ApiTokenAbility } from '#app/api-tokens/constants/api-token'
import { proposalsEnabled } from '#app/architecture-proposals/services/owned-proposal'
import { codeGraphRoutesEnabled } from '#app/code-graphs/services/code-graph-flag'
import { isFeatureEnabled } from '#app/feature-flags/services/feature-flags'
import { buildMcpServer } from '#app/mcp/services/mcp-server'
import { modelEnabled } from '#app/model/services/model-flag'
import { requirementVerdictsEnabled } from '#app/requirement-verdicts/services/requirement-verdicts-flag'

const MCP_NOT_FOUND = { error: { message: 'Not found' } } as const
const POST_ONLY = { error: { message: 'This MCP server only answers POST requests.' } } as const
const READ_NEEDED = {
  error: { message: `This API token does not have the "${ApiTokenAbility.Read}" ability.` },
} as const

/**
 * `/mcp`: the Model Context Protocol endpoint (Streamable HTTP, stateless, JSON answers) coding
 * agents read a project's diagrams and conventions through. API tokens only, behind `mcp-server`.
 */
export default class McpController {
  async handle({ request, response, auth }: HttpContext) {
    const user = auth.use('api').getUserOrFail()
    if (!(await isFeatureEnabled(FeatureFlagKey.McpServer, user))) {
      return response.notFound(MCP_NOT_FOUND)
    }
    // Every MCP call is a POST, so `tokenAbility` (which reads the method) cannot tell: every
    // token needs `read`, and `write` decides below whether the tools that write are listed.
    if (!user.currentAccessToken.allows(ApiTokenAbility.Read)) {
      return response.forbidden(READ_NEEDED)
    }
    // No stream from the server and no session to end: the protocol asks for a 405 here.
    if (request.method() !== 'POST') return response.methodNotAllowed(POST_ONLY)

    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers())) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }

    // One server and one transport per request: nothing is kept between two calls.
    const server = buildMcpServer(user, {
      codeMaps: await isFeatureEnabled(FeatureFlagKey.CodeMaps, user),
      requirementVerdicts: await requirementVerdictsEnabled(user),
      codeGraph: await codeGraphRoutesEnabled(user),
      designRecords: await isFeatureEnabled(FeatureFlagKey.DesignRecords, user),
      // The tools that write are only listed to a token that may write: for any other, a call to
      // one is the SDK's own tool error ("not found"), like a tool behind an off flag.
      write: user.currentAccessToken.allows(ApiTokenAbility.Write),
      model: await modelEnabled(user),
      architectureAgents: await proposalsEnabled(user),
      // Its id and name only, stored with a proposal: never its value nor its hash.
      token: {
        id: Number(user.currentAccessToken.identifier),
        name: user.currentAccessToken.name,
      },
    })
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true })
    await server.connect(transport)
    try {
      const answer = await transport.handleRequest(
        new Request(request.completeUrl(), { method: 'POST', headers }),
        { parsedBody: request.body() },
      )
      // The protocol's own status and body, relayed as they are (not a route the web client calls).
      const contentType = answer.headers.get('content-type')
      if (contentType) response.header('content-type', contentType)
      return response.status(answer.status).send(await answer.text())
    } finally {
      await server.close()
    }
  }
}
