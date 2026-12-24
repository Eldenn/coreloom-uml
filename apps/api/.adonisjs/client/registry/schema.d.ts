/* eslint-disable prettier/prettier */
/// <reference path="../manifest.d.ts" />

import type { ExtractBody, ExtractErrorResponse, ExtractQuery, ExtractQueryForGet, ExtractResponse } from '@tuyau/core/types'
import type { InferInput, SimpleError } from '@vinejs/vine/types'

export type ParamValue = string | number | bigint | boolean

export interface Registry {
  'health': {
    methods: ["GET","HEAD"]
    pattern: '/health'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/health/controllers/health-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/health/controllers/health-controller').default['handle']>>>
    }
  }
  'auth.register': {
    methods: ["POST"]
    pattern: '/auth/register'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/auth/validators/auth-input').registerInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/auth/validators/auth-input').registerInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/register-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/register-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'auth.options': {
    methods: ["GET","HEAD"]
    pattern: '/auth/options'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/auth-options-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/auth-options-controller').default['handle']>>>
    }
  }
  'auth.login': {
    methods: ["POST"]
    pattern: '/auth/login'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/auth/validators/auth-input').loginInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/auth/validators/auth-input').loginInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/login-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/login-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'auth.logout': {
    methods: ["POST"]
    pattern: '/auth/logout'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/logout-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/logout-controller').default['handle']>>>
    }
  }
  'auth.me': {
    methods: ["GET","HEAD"]
    pattern: '/auth/me'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/me-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/me-controller').default['handle']>>>
    }
  }
  'auth.forgot_password': {
    methods: ["POST"]
    pattern: '/auth/forgot-password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/auth/validators/auth-input').forgotPasswordInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/auth/validators/auth-input').forgotPasswordInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/forgot-password-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/forgot-password-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'auth.reset_password': {
    methods: ["POST"]
    pattern: '/auth/reset-password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/auth/validators/auth-input').resetPasswordInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/auth/validators/auth-input').resetPasswordInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/reset-password-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/reset-password-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'auth.verify_email': {
    methods: ["GET","HEAD"]
    pattern: '/auth/verify-email'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/auth/validators/auth-input').verifyEmailInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/verify-email-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/verify-email-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'auth.resend_verification': {
    methods: ["POST"]
    pattern: '/auth/resend-verification'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/auth/controllers/resend-verification-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/auth/controllers/resend-verification-controller').default['handle']>>>
    }
  }
  'cli_logins.start': {
    methods: ["POST"]
    pattern: '/cli/logins'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').startCliLoginInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').startCliLoginInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'cli_logins.collect': {
    methods: ["POST"]
    pattern: '/cli/logins/collect'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').collectCliLoginInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').collectCliLoginInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['collect']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['collect']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'cli_logins.show': {
    methods: ["GET","HEAD"]
    pattern: '/cli/logins/:userCode'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { userCode: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['show']>>>
    }
  }
  'cli_logins.answer': {
    methods: ["PUT"]
    pattern: '/cli/logins/:userCode'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').answerCliLoginInput)>>
      paramsTuple: [ParamValue]
      params: { userCode: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/cli-logins/validators/cli-logins-input').answerCliLoginInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['answer']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/cli-logins/controllers/cli-logins-controller').default['answer']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'users.show': {
    methods: ["GET","HEAD"]
    pattern: '/users/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/users/controllers/users-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/users/controllers/users-controller').default['show']>>>
    }
  }
  'projects.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/projects/validators/projects-input').listProjectsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.store': {
    methods: ["POST"]
    pattern: '/projects'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/projects/validators/projects-input').createProjectInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/projects/validators/projects-input').createProjectInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['show']>>>
    }
  }
  'projects.update': {
    methods: ["PATCH"]
    pattern: '/projects/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/projects/validators/projects-input').updateProjectInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/projects/validators/projects-input').updateProjectInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.destroy': {
    methods: ["DELETE"]
    pattern: '/projects/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/projects/controllers/projects-controller').default['destroy']>>>
    }
  }
  'projects.agent_config.generations.latest': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/agent-config/generations/latest'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['latestOfProject']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['latestOfProject']>>>
    }
  }
  'projects.agent_config.update': {
    methods: ["PUT"]
    pattern: '/projects/:id/agent-config'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').setProjectAgentConfigInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').setProjectAgentConfigInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/project-agent-config-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/project-agent-config-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_maps.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/code-maps'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').listCodeMapsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_maps.conformance': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/code-maps/conformance'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').showCodeConformanceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-conformance-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-conformance-controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_maps.store': {
    methods: ["POST"]
    pattern: '/projects/:id/code-maps'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').createCodeMapInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').createCodeMapInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_maps.github': {
    methods: ["POST"]
    pattern: '/projects/:id/code-maps/github'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').importGithubCodeMapInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').importGithubCodeMapInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_maps.follow.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/code-maps/github/follow'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['showFollow']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['showFollow']>>>
    }
  }
  'projects.code_maps.follow.destroy': {
    methods: ["DELETE"]
    pattern: '/projects/:id/code-maps/github/follow'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['destroyFollow']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-imports-controller').default['destroyFollow']>>>
    }
  }
  'code_maps.show': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['show']>>>
    }
  }
  'code_maps.destroy': {
    methods: ["DELETE"]
    pattern: '/code-maps/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-maps-controller').default['destroy']>>>
    }
  }
  'code_maps.links.show': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/links'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').showCodeMapLinksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-links-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-links-controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.links.update': {
    methods: ["PUT"]
    pattern: '/code-maps/:id/links'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').updateCodeMapLinksInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').updateCodeMapLinksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-links-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-links-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.processes.index': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/processes'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-processes-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-processes-controller').default['index']>>>
    }
  }
  'code_maps.suggestions.index': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/suggestions'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['index']>>>
    }
  }
  'code_maps.graph.show': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/graph'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graphs-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graphs-controller').default['show']>>>
    }
  }
  'code_maps.graph.node': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/graph/nodes'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-graphs/validators/code-graphs-input').codeGraphNodeInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graphs-controller').default['node']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graphs-controller').default['node']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.graph.texts.index': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/graph/texts'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['index']>>>
    }
  }
  'code_map_suggestions.update': {
    methods: ["PATCH"]
    pattern: '/code-map-suggestions/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').updateSuggestionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').updateSuggestionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.connection.show': {
    methods: ["GET","HEAD"]
    pattern: '/github/connection'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['show']>>>
    }
  }
  'github.connection.start': {
    methods: ["POST"]
    pattern: '/github/connection/start'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').startGithubConnectionInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').startGithubConnectionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.connection.store': {
    methods: ["POST"]
    pattern: '/github/connection'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').completeGithubConnectionInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').completeGithubConnectionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.connection.destroy': {
    methods: ["DELETE"]
    pattern: '/github/connection'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-connection-controller').default['destroy']>>>
    }
  }
  'github.agent_connection.show': {
    methods: ["GET","HEAD"]
    pattern: '/github/agent-connection'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['show']>>>
    }
  }
  'github.agent_connection.start': {
    methods: ["POST"]
    pattern: '/github/agent-connection/start'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').startGithubConnectionInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').startGithubConnectionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.agent_connection.store': {
    methods: ["POST"]
    pattern: '/github/agent-connection'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').completeGithubConnectionInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').completeGithubConnectionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.agent_connection.repositories': {
    methods: ["GET","HEAD"]
    pattern: '/github/agent-connection/repositories'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['repositories']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['repositories']>>>
    }
  }
  'github.agent_connection.destroy': {
    methods: ["DELETE"]
    pattern: '/github/agent-connection'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-connection-controller').default['destroy']>>>
    }
  }
  'github.agent_token': {
    methods: ["POST"]
    pattern: '/github/agent-token'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-token-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-agent-token-controller').default['store']>>>
    }
  }
  'admin.github_app.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/github-app'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['show']>>>
    }
  }
  'admin.github_app.start': {
    methods: ["POST"]
    pattern: '/admin/github-app/manifest'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').startGithubAppInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').startGithubAppInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.github_app.store': {
    methods: ["POST"]
    pattern: '/admin/github-app'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/github/validators/github-input').completeGithubAppInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/github/validators/github-input').completeGithubAppInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.github_app.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/github-app'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/admin-github-app-controller').default['destroy']>>>
    }
  }
  'admin.web_search.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/web-search'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['show']>>>
    }
  }
  'admin.web_search.update': {
    methods: ["PUT"]
    pattern: '/admin/web-search'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/web-search/validators/web-search-input').saveWebSearchInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/web-search/validators/web-search-input').saveWebSearchInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.web_search.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/web-search'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/web-search/controllers/admin-web-search-controller').default['destroy']>>>
    }
  }
  'admin.convention_evals.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/convention-evals'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/admin-convention-evals-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/admin-convention-evals-controller').default['show']>>>
    }
  }
  'admin.convention_evals.update': {
    methods: ["PUT"]
    pattern: '/admin/convention-evals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').saveConventionEvalSettingsInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').saveConventionEvalSettingsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/admin-convention-evals-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/admin-convention-evals-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'github.webhook': {
    methods: ["POST"]
    pattern: '/github/webhook'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/github/controllers/github-webhook-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/github/controllers/github-webhook-controller').default['handle']>>>
    }
  }
  'projects.requirements.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirements'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/requirements/validators/requirements-input').listRequirementsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.requirements.store': {
    methods: ["POST"]
    pattern: '/projects/:id/requirements'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirements/validators/requirements-input').createRequirementInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirements/validators/requirements-input').createRequirementInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.requirements.extractions.store': {
    methods: ["POST"]
    pattern: '/projects/:id/requirements/extractions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirements/validators/requirements-input').extractRequirementsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirements/validators/requirements-input').extractRequirementsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirement-extractions-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirement-extractions-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'requirements.update': {
    methods: ["PATCH"]
    pattern: '/requirements/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirements/validators/requirements-input').updateRequirementInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirements/validators/requirements-input').updateRequirementInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-edits-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-edits-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'requirements.destroy': {
    methods: ["DELETE"]
    pattern: '/requirements/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirements/controllers/requirements-controller').default['destroy']>>>
    }
  }
  'projects.decisions.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/decisions'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/decisions/validators/decisions-input').listDecisionsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.decisions.store': {
    methods: ["POST"]
    pattern: '/projects/:id/decisions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/decisions/validators/decisions-input').createDecisionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/decisions/validators/decisions-input').createDecisionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'decisions.update': {
    methods: ["PATCH"]
    pattern: '/decisions/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/decisions/validators/decisions-input').updateDecisionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/decisions/validators/decisions-input').updateDecisionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'decisions.destroy': {
    methods: ["DELETE"]
    pattern: '/decisions/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/decisions-controller').default['destroy']>>>
    }
  }
  'projects.design_review.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/design-review'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-review-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-review-controller').default['show']>>>
    }
  }
  'architectures.design_review.store': {
    methods: ["POST"]
    pattern: '/architectures/:id/design-review'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/decisions/validators/decisions-input').reviewDesignInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/decisions/validators/decisions-input').reviewDesignInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-review-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-review-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'design_findings.update': {
    methods: ["PATCH"]
    pattern: '/design-findings/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/decisions/validators/decisions-input').updateDesignFindingInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/decisions/validators/decisions-input').updateDesignFindingInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-findings-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/decisions/controllers/design-findings-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.requirement_code_links.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirement-code-links'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['index']>>>
    }
  }
  'projects.requirements.status': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirements/status'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-status-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-status-controller').default['show']>>>
    }
  }
  'requirements.code_links.proposals.store': {
    methods: ["POST"]
    pattern: '/requirements/:id/code-links/proposals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').proposeRequirementLinksInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').proposeRequirementLinksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['propose']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['propose']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'requirements.code_links.store': {
    methods: ["POST"]
    pattern: '/requirements/:id/code-links'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').createRequirementLinkInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').createRequirementLinkInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'requirement_code_links.update': {
    methods: ["PATCH"]
    pattern: '/requirement-code-links/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').updateRequirementLinkInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-code-links-input').updateRequirementLinkInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'requirement_code_links.destroy': {
    methods: ["DELETE"]
    pattern: '/requirement-code-links/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-code-links-controller').default['destroy']>>>
    }
  }
  'projects.requirement_reviews.estimate': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirement-reviews/estimate'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').reviewEstimateInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['estimate']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['estimate']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.requirement_verdicts.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirement-verdicts'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['verdicts']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['verdicts']>>>
    }
  }
  'requirement_verdicts.update': {
    methods: ["PATCH"]
    pattern: '/requirement-verdicts/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').updateVerdictInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').updateVerdictInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['resolve']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['resolve']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.verdict_runs.store': {
    methods: ["POST"]
    pattern: '/projects/:id/verdict-runs'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').startVerdictsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').startVerdictsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-reviews-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.requirement_reviews.rule_modules': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/requirement-reviews/rule-modules'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').reviewEstimateInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-rule-proposals-controller').default['modules']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-rule-proposals-controller').default['modules']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_rule_runs.store': {
    methods: ["POST"]
    pattern: '/projects/:id/code-rule-runs'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').startCodeRulesInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/requirement-reviews-input').startCodeRulesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-rule-proposals-controller').default['start']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/requirement-rule-proposals-controller').default['start']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_rule_proposals.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/code-rule-proposals'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['index']>>>
    }
  }
  'projects.code_rule_proposals.destroy_all': {
    methods: ["DELETE"]
    pattern: '/projects/:id/code-rule-proposals'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroyAll']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroyAll']>>>
    }
  }
  'projects.code_rule_proposals.accept_many': {
    methods: ["POST"]
    pattern: '/projects/:id/code-rule-proposals/accept'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/code-rule-proposals-input').ruleProposalBatchInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/code-rule-proposals-input').ruleProposalBatchInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['acceptMany']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['acceptMany']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.code_rule_proposals.destroy_many': {
    methods: ["POST"]
    pattern: '/projects/:id/code-rule-proposals/delete'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/requirement-verdicts/validators/code-rule-proposals-input').ruleProposalBatchInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/requirement-verdicts/validators/code-rule-proposals-input').ruleProposalBatchInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroyMany']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroyMany']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_rule_proposals.destroy': {
    methods: ["DELETE"]
    pattern: '/code-rule-proposals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['destroy']>>>
    }
  }
  'code_rule_proposals.accept': {
    methods: ["POST"]
    pattern: '/code-rule-proposals/:id/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['accept']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/requirement-verdicts/controllers/code-rule-proposals-controller').default['accept']>>>
    }
  }
  'projects.ai_runs.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/ai-runs'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/ai-runs/validators/ai-runs-input').listAiRunsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/ai-runs/controllers/ai-runs-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/ai-runs/controllers/ai-runs-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'ai_runs.cancel': {
    methods: ["POST"]
    pattern: '/ai-runs/:id/cancel'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/ai-runs/controllers/ai-runs-controller').default['cancel']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/ai-runs/controllers/ai-runs-controller').default['cancel']>>>
    }
  }
  'projects.webhooks.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/webhooks'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').listWebhooksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.webhooks.store': {
    methods: ["POST"]
    pattern: '/projects/:id/webhooks'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').createWebhookInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').createWebhookInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.webhooks.update': {
    methods: ["PATCH"]
    pattern: '/projects/:id/webhooks/:webhookId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').updateWebhookInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').updateWebhookInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.webhooks.destroy': {
    methods: ["DELETE"]
    pattern: '/projects/:id/webhooks/:webhookId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['destroy']>>>
    }
  }
  'projects.webhooks.secret': {
    methods: ["POST"]
    pattern: '/projects/:id/webhooks/:webhookId/secret'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['regenerateSecret']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['regenerateSecret']>>>
    }
  }
  'projects.webhooks.ping': {
    methods: ["POST"]
    pattern: '/projects/:id/webhooks/:webhookId/ping'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['ping']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhooks-controller').default['ping']>>>
    }
  }
  'projects.webhooks.deliveries.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/webhooks/:webhookId/deliveries'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/webhooks/validators/webhooks-input').listWebhookDeliveriesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhook-deliveries-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhook-deliveries-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.webhooks.deliveries.resend': {
    methods: ["POST"]
    pattern: '/projects/:id/webhooks/:webhookId/deliveries/:deliveryId/resend'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; webhookId: ParamValue; deliveryId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhook-deliveries-controller').default['resend']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/webhooks/controllers/webhook-deliveries-controller').default['resend']>>>
    }
  }
  'projects.proposals.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/proposals'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/architecture-proposals/validators/architecture-proposals-input').listProposalsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'projects.proposals.count': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/proposals/count'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['count']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['count']>>>
    }
  }
  'proposals.show': {
    methods: ["GET","HEAD"]
    pattern: '/proposals/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['show']>>>
    }
  }
  'proposals.reject_rest': {
    methods: ["POST"]
    pattern: '/proposals/:id/reject-rest'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['rejectRest']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['rejectRest']>>>
    }
  }
  'proposals.drafts': {
    methods: ["POST"]
    pattern: '/proposals/:id/drafts'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/architecture-proposals/validators/architecture-proposals-input').draftProposalTextsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/architecture-proposals/validators/architecture-proposals-input').draftProposalTextsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['drafts']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/architecture-proposals-controller').default['drafts']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'proposal_items.accept': {
    methods: ["POST"]
    pattern: '/proposal-items/:id/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['accept']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['accept']>>>
    }
  }
  'proposal_items.reject': {
    methods: ["POST"]
    pattern: '/proposal-items/:id/reject'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['reject']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['reject']>>>
    }
  }
  'proposal_items.update': {
    methods: ["PATCH"]
    pattern: '/proposal-items/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/architecture-proposals/validators/architecture-proposals-input').editProposalItemInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/architecture-proposals/validators/architecture-proposals-input').editProposalItemInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'proposal_items.propose_again': {
    methods: ["POST"]
    pattern: '/proposal-items/:id/propose-again'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['proposeAgain']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architecture-proposals/controllers/proposal-items-controller').default['proposeAgain']>>>
    }
  }
  'projects.code_reviews.index': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/code-reviews'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').listCodeReviewsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_reviews.store': {
    methods: ["POST"]
    pattern: '/code-reviews'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').createCodeReviewInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').createCodeReviewInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_reviews.show': {
    methods: ["GET","HEAD"]
    pattern: '/code-reviews/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['show']>>>
    }
  }
  'code_reviews.destroy': {
    methods: ["DELETE"]
    pattern: '/code-reviews/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-reviews-controller').default['destroy']>>>
    }
  }
  'code_review_findings.update': {
    methods: ["PATCH"]
    pattern: '/code-review-findings/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').updateCodeReviewFindingInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').updateCodeReviewFindingInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-review-findings-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-review-findings-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_reviews.diagrams.store': {
    methods: ["POST"]
    pattern: '/code-reviews/:id/diagrams/:diagramId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').reviewDiagramInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; diagramId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-reviews/validators/code-reviews-input').reviewDiagramInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-review-diagrams-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-reviews/controllers/code-review-diagrams-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.graph.texts.store': {
    methods: ["POST"]
    pattern: '/code-maps/:id/graph/texts'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-graphs/validators/code-graph-texts-input').writeCodeGraphTextsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-graphs/validators/code-graph-texts-input').writeCodeGraphTextsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_graph_texts.update': {
    methods: ["PATCH"]
    pattern: '/code-graph-texts/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-graphs/validators/code-graph-texts-input').updateCodeGraphTextInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-graphs/validators/code-graph-texts-input').updateCodeGraphTextInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-graphs/controllers/code-graph-texts-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.source.show': {
    methods: ["GET","HEAD"]
    pattern: '/code-maps/:id/source'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/code-maps/validators/code-map-source-input').codeSourceViewInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-source-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-source-controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.processes.propose': {
    methods: ["POST"]
    pattern: '/code-maps/:id/processes/propose'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').proposeProcessInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').proposeProcessInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-process-proposals-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-process-proposals-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_maps.suggestions.store': {
    methods: ["POST"]
    pattern: '/code-maps/:id/suggestions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').suggestDiagramsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').suggestDiagramsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestions-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'code_map_suggestions.draft': {
    methods: ["POST"]
    pattern: '/code-map-suggestions/:id/draft'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').draftSuggestionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/code-maps/validators/code-maps-input').draftSuggestionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestion-drafts-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/code-maps/controllers/code-map-suggestion-drafts-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.index': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').listAgentConfigsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.store': {
    methods: ["POST"]
    pattern: '/agent-configs'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentConfigInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentConfigInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.merges.store': {
    methods: ["POST"]
    pattern: '/agent-configs/merge'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').mergeAgentConfigsInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').mergeAgentConfigsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-merges-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-merges-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.show': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['show']>>>
    }
  }
  'agent_configs.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentConfigInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentConfigInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-controller').default['destroy']>>>
    }
  }
  'agent_configs.ready_rules.update': {
    methods: ["PUT"]
    pattern: '/agent-configs/:id/ready-rules/:slot'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentReadyRulesInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; slot: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentReadyRulesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-ready-rules-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-ready-rules-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.skills.update': {
    methods: ["PUT"]
    pattern: '/agent-configs/:id/skills'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentSkillsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentSkillsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-skills-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-skills-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.rules.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/rules'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRuleInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRuleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.rules.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/rules/:ruleId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentRuleInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; ruleId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentRuleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.rules.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/rules/:ruleId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; ruleId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-rules-controller').default['destroy']>>>
    }
  }
  'agent_configs.roles.suggestions': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/roles/suggestions'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['suggestions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['suggestions']>>>
    }
  }
  'agent_configs.roles.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/roles'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRoleFromPresetInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRoleInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRoleFromPresetInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentRoleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.roles.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/roles/:roleId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentRoleInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; roleId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentRoleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.roles.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/roles/:roleId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; roleId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-roles-controller').default['destroy']>>>
    }
  }
  'agent_configs.teams.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/teams'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentTeamInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentTeamInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.teams.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/teams/:teamId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentTeamInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; teamId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentTeamInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.teams.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/teams/:teamId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; teamId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['destroy']>>>
    }
  }
  'agent_configs.head.update': {
    methods: ["PUT"]
    pattern: '/agent-configs/:id/head'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentHeadInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentHeadInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['updateHead']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-teams-controller').default['updateHead']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.workflows.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/workflows'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowFromTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowFromOwnTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowFromTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowFromOwnTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentWorkflowInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.workflows.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/workflows/:workflowId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentWorkflowInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; workflowId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentWorkflowInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.workflows.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/workflows/:workflowId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; workflowId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-workflows-controller').default['destroy']>>>
    }
  }
  'agent_configs.tools.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/tools'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolFromBuiltinInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolFromCatalogInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolFromBuiltinInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolFromCatalogInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createAgentToolInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.tools.update': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/tools/:toolId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentToolInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; toolId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateAgentToolInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.tools.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/tools/:toolId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; toolId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['destroy']>>>
    }
  }
  'agent_configs.generations.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/generations'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['store']>>>
    }
  }
  'agent_configs.generations.index': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/generations'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').listAgentGenerationsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.generations.latest': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/generations/latest'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['latest']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['latest']>>>
    }
  }
  'agent_configs.generations.show': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/generations/:generationId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; generationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['show']>>>
    }
  }
  'agent_configs.generations.skill_files': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/generations/:generationId/skill-files'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; generationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['skillFiles']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-generations-controller').default['skillFiles']>>>
    }
  }
  'agent_configs.tools.values.save': {
    methods: ["PUT"]
    pattern: '/agent-configs/:id/tools/:toolId/values/:name'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentToolValueInput)>>
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; toolId: ParamValue; name: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentToolValueInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['saveValue']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['saveValue']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.tools.values.destroy': {
    methods: ["DELETE"]
    pattern: '/agent-configs/:id/tools/:toolId/values/:name'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; toolId: ParamValue; name: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['destroyValue']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-tools-controller').default['destroyValue']>>>
    }
  }
  'agent_configs.generations.tools.launch': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/generations/:generationId/tools/:slug/launch'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; generationId: ParamValue; slug: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-tool-launch-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-tool-launch-controller').default['show']>>>
    }
  }
  'agent_configs.proposals.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/proposals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentProposalsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentProposalsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-proposals-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-proposals-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.research.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/research'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentResearchInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentResearchInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-research-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-research-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.research.show': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/research'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-research-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-research-controller').default['show']>>>
    }
  }
  'agent_configs.imports.store': {
    methods: ["POST"]
    pattern: '/agent-configs/:id/imports'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentImportInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').agentImportInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-imports-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/agent-config-imports-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.evals.index': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/evals'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').listConventionEvalsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.evals.trend': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/evals/trend'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['trend']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['trend']>>>
    }
  }
  'agent_configs.evals.tasks': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/evals/tasks'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').listConventionEvalsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['tasks']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['tasks']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'agent_configs.evals.show': {
    methods: ["GET","HEAD"]
    pattern: '/agent-configs/:id/evals/:runId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; runId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['show']>>>
    }
  }
  'agent_configs.evals.trials.judge': {
    methods: ["PATCH"]
    pattern: '/agent-configs/:id/evals/:runId/trials/:trialId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').judgeTrialInput)>>
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; runId: ParamValue; trialId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/convention-evals/validators/convention-evals-input').judgeTrialInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['judge']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/convention-evals/controllers/convention-evals-controller').default['judge']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'llm.providers': {
    methods: ["GET","HEAD"]
    pattern: '/llm/providers'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm/controllers/llm-providers-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm/controllers/llm-providers-controller').default['index']>>>
    }
  }
  'llm.test': {
    methods: ["POST"]
    pattern: '/llm/test'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/llm/validators/llm-input').llmCallInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/llm/validators/llm-input').llmCallInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm/controllers/llm-test-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm/controllers/llm-test-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'llm.connections.openai_codex.attempts.store': {
    methods: ["POST"]
    pattern: '/llm/connections/openai-codex/attempts'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['store']>>>
    }
  }
  'llm.connections.openai_codex.attempts.show': {
    methods: ["GET","HEAD"]
    pattern: '/llm/connections/openai-codex/attempts/:attemptId'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { attemptId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['show']>>>
    }
  }
  'llm.connections.openai_codex.destroy': {
    methods: ["DELETE"]
    pattern: '/llm/connections/openai-codex'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/codex-connection-controller').default['destroy']>>>
    }
  }
  'llm.connections.claude_code.login.store': {
    methods: ["POST"]
    pattern: '/llm/connections/claude-code/login'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['store']>>>
    }
  }
  'llm.connections.claude_code.login.code': {
    methods: ["POST"]
    pattern: '/llm/connections/claude-code/login/code'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/llm-connections/validators/llm-connections-input').claudeCodeInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/llm-connections/validators/llm-connections-input').claudeCodeInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['code']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['code']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'llm.connections.claude_code.destroy': {
    methods: ["DELETE"]
    pattern: '/llm/connections/claude-code'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/claude-code-connection-controller').default['destroy']>>>
    }
  }
  'llm.api_keys.save': {
    methods: ["PUT"]
    pattern: '/llm/api-keys/:kind'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/llm-connections/validators/llm-connections-input').saveApiKeyInput)>>
      paramsTuple: [ParamValue]
      params: { kind: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/llm-connections/validators/llm-connections-input').saveApiKeyInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/llm-api-key-controller').default['save']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/llm-api-key-controller').default['save']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'llm.api_keys.destroy': {
    methods: ["DELETE"]
    pattern: '/llm/api-keys/:kind'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { kind: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/llm-api-key-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/llm-connections/controllers/llm-api-key-controller').default['destroy']>>>
    }
  }
  'rule_packs.index': {
    methods: ["GET","HEAD"]
    pattern: '/rule-packs'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/rule-packs-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/rule-packs-controller').default['index']>>>
    }
  }
  'role_presets.index': {
    methods: ["GET","HEAD"]
    pattern: '/role-presets'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/role-presets-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/role-presets-controller').default['index']>>>
    }
  }
  'workflow_templates.store': {
    methods: ["POST"]
    pattern: '/workflow-templates'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromWorkflowInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromBuiltinInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromWorkflowInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromBuiltinInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateFromTemplateInput)>|InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').createWorkflowTemplateInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'workflow_templates.update': {
    methods: ["PATCH"]
    pattern: '/workflow-templates/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateWorkflowTemplateInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/agent-configs/validators/agent-configs-input').updateWorkflowTemplateInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'workflow_templates.destroy': {
    methods: ["DELETE"]
    pattern: '/workflow-templates/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['destroy']>>>
    }
  }
  'workflow_templates.index': {
    methods: ["GET","HEAD"]
    pattern: '/workflow-templates'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/agent-configs/controllers/workflow-templates-controller').default['index']>>>
    }
  }
  'skills.index': {
    methods: ["GET","HEAD"]
    pattern: '/skills'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/skills/validators/skills-input').listSkillsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'skills.stats': {
    methods: ["GET","HEAD"]
    pattern: '/skills/stats'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['stats']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['stats']>>>
    }
  }
  'skills.events': {
    methods: ["GET","HEAD"]
    pattern: '/skills/events'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-events-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-events-controller').default['handle']>>>
    }
  }
  'skills.show': {
    methods: ["GET","HEAD"]
    pattern: '/skills/:slug'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { slug: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['show']>>>
    }
  }
  'skills.copy': {
    methods: ["GET","HEAD"]
    pattern: '/skills/:slug/copy'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { slug: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/skills/validators/skills-input').skillCopyInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['copy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/skills-controller').default['copy']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'tools.index': {
    methods: ["GET","HEAD"]
    pattern: '/tools'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/tools/validators/tools-input').listToolsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/tools/controllers/tools-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/tools/controllers/tools-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tools.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/tools'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/tools/validators/tools-input').listAdminToolsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tools.refresh': {
    methods: ["POST"]
    pattern: '/admin/tools/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['refresh']>>>
    }
  }
  'admin.tools.update': {
    methods: ["PATCH"]
    pattern: '/admin/tools/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/tools/validators/tools-input').blockToolInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/tools/validators/tools-input').blockToolInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tools-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tool_versions.update': {
    methods: ["PATCH"]
    pattern: '/admin/tool-versions/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/tools/validators/tools-input').reviewToolVersionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/tools/validators/tools-input').reviewToolVersionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tool-versions-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/tools/controllers/admin-tool-versions-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_versions.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/skill-versions'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/skills/validators/skill-versions-input').listSkillVersionsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_versions.store': {
    methods: ["POST"]
    pattern: '/admin/skill-versions'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skill-versions-input').captureSkillVersionInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skill-versions-input').captureSkillVersionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_versions.scans': {
    methods: ["POST"]
    pattern: '/admin/skill-versions/scans'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['scans']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['scans']>>>
    }
  }
  'admin.skill_versions.scan': {
    methods: ["POST"]
    pattern: '/admin/skill-versions/:id/scan'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['scan']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['scan']>>>
    }
  }
  'admin.skill_versions.model_review': {
    methods: ["POST"]
    pattern: '/admin/skill-versions/:id/model-review'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skill-versions-input').modelReviewSkillVersionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skill-versions-input').modelReviewSkillVersionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['modelReview']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['modelReview']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_versions.show': {
    methods: ["GET","HEAD"]
    pattern: '/admin/skill-versions/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['show']>>>
    }
  }
  'admin.skill_versions.update': {
    methods: ["PATCH"]
    pattern: '/admin/skill-versions/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skill-versions-input').reviewSkillVersionInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skill-versions-input').reviewSkillVersionInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-versions-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skills.refresh': {
    methods: ["POST"]
    pattern: '/admin/skills/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skills-controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skills-controller').default['refresh']>>>
    }
  }
  'admin.skills.update': {
    methods: ["PATCH"]
    pattern: '/admin/skills/:slug'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skills-input').blockSkillInput)>>
      paramsTuple: [ParamValue]
      params: { slug: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skills-input').blockSkillInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skills-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skills-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_affinity_reviews.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/skill-affinity-reviews'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/skills/validators/skills-input').listAffinityReviewsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-affinity-reviews-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-affinity-reviews-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_affinity_reviews.update': {
    methods: ["PATCH"]
    pattern: '/admin/skill-affinity-reviews/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skills-input').decideAffinityInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skills-input').decideAffinityInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-affinity-reviews-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-affinity-reviews-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.jobs.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/jobs'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-queue-jobs-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-queue-jobs-controller').default['index']>>>
    }
  }
  'admin.tasks.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/tasks'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').listTasksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tasks.stop': {
    methods: ["POST"]
    pattern: '/admin/tasks/stops'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').taskInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').taskInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['stop']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['stop']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tasks.retry': {
    methods: ["POST"]
    pattern: '/admin/tasks/retries'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').taskInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').taskInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['retry']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['retry']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.tasks.remove': {
    methods: ["POST"]
    pattern: '/admin/tasks/removals'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').removeTasksInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/queue-jobs/validators/tasks-input').removeTasksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['remove']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/queue-jobs/controllers/admin-tasks-controller').default['remove']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_sources.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/skill-sources'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['index']>>>
    }
  }
  'admin.skill_sources.store': {
    methods: ["POST"]
    pattern: '/admin/skill-sources'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skill-sources-input').createSkillSourceInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skill-sources-input').createSkillSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_sources.update': {
    methods: ["PATCH"]
    pattern: '/admin/skill-sources/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skill-sources-input').updateSkillSourceInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skill-sources-input').updateSkillSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.skill_sources.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/skill-sources/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-sources-controller').default['destroy']>>>
    }
  }
  'admin.skills.topics': {
    methods: ["PATCH"]
    pattern: '/admin/skills/:slug/topics'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/skills/validators/skills-input').reviewSkillTopicsInput)>>
      paramsTuple: [ParamValue]
      params: { slug: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/skills/validators/skills-input').reviewSkillTopicsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-topics-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/skills/controllers/admin-skill-topics-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'watch.articles.index': {
    methods: ["GET","HEAD"]
    pattern: '/watch/articles'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/watch/validators/watch-input').listWatchArticlesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/watch-articles-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/watch-articles-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.watch.sources.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/watch/sources'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['sources']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['sources']>>>
    }
  }
  'admin.watch.sources.store': {
    methods: ["POST"]
    pattern: '/admin/watch/sources'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/watch/validators/watch-input').createWatchSourceInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/watch/validators/watch-input').createWatchSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['storeSource']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['storeSource']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.watch.sources.update': {
    methods: ["PATCH"]
    pattern: '/admin/watch/sources/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/watch/validators/watch-input').updateWatchSourceInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/watch/validators/watch-input').updateWatchSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['updateSource']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['updateSource']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.watch.sources.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/watch/sources/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['destroySource']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['destroySource']>>>
    }
  }
  'admin.watch.refresh': {
    methods: ["POST"]
    pattern: '/admin/watch/refresh'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['refresh']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['refresh']>>>
    }
  }
  'admin.watch.articles.update': {
    methods: ["PATCH"]
    pattern: '/admin/watch/articles/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/watch/validators/watch-input').updateWatchArticleInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/watch/validators/watch-input').updateWatchArticleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['updateArticle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['updateArticle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.watch.blocked_sites.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/watch/blocked-sites'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['blockedSites']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['blockedSites']>>>
    }
  }
  'admin.watch.blocked_sites.store': {
    methods: ["POST"]
    pattern: '/admin/watch/blocked-sites'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/watch/validators/watch-input').blockWatchSiteInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/watch/validators/watch-input').blockWatchSiteInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['blockSite']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['blockSite']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'admin.watch.blocked_sites.destroy': {
    methods: ["DELETE"]
    pattern: '/admin/watch/blocked-sites/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['unblockSite']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/watch/controllers/admin-watch-controller').default['unblockSite']>>>
    }
  }
  'exports.store': {
    methods: ["POST"]
    pattern: '/exports'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/transfers/validators/transfers-input').exportInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/transfers/validators/transfers-input').exportInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/transfers/controllers/exports-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/transfers/controllers/exports-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'imports.store': {
    methods: ["POST"]
    pattern: '/imports'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/transfers/validators/transfers-input').importInput)>|InferInput<(typeof import('#app/transfers/validators/transfers-input').bundleInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/transfers/validators/transfers-input').importInput)>|InferInput<(typeof import('#app/transfers/validators/transfers-input').bundleInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/transfers/controllers/imports-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/transfers/controllers/imports-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.index': {
    methods: ["GET","HEAD"]
    pattern: '/architectures'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/architectures/validators/architectures-input').listArchitecturesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.store': {
    methods: ["POST"]
    pattern: '/architectures'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/architectures/validators/architectures-input').createArchitectureInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/architectures/validators/architectures-input').createArchitectureInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.show': {
    methods: ["GET","HEAD"]
    pattern: '/architectures/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['show']>>>
    }
  }
  'architectures.update': {
    methods: ["PATCH"]
    pattern: '/architectures/:id'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/architectures/validators/architectures-input').updateArchitectureInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/architectures/validators/architectures-input').updateArchitectureInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.destroy': {
    methods: ["DELETE"]
    pattern: '/architectures/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/architectures-controller').default['destroy']>>>
    }
  }
  'architectures.duplicate': {
    methods: ["POST"]
    pattern: '/architectures/:id/duplicate'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/architectures/controllers/duplicate-architecture-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/architectures/controllers/duplicate-architecture-controller').default['handle']>>>
    }
  }
  'architectures.diagrams.store': {
    methods: ["POST"]
    pattern: '/architectures/:id/diagrams'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').createDiagramInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').createDiagramInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.diagrams.reorder': {
    methods: ["PUT"]
    pattern: '/architectures/:id/diagrams/order'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').reorderDiagramsInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').reorderDiagramsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/reorder-diagrams-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/reorder-diagrams-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.diagrams.update': {
    methods: ["PATCH"]
    pattern: '/architectures/:id/diagrams/:diagramId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').updateDiagramInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; diagramId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').updateDiagramInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.diagrams.destroy': {
    methods: ["DELETE"]
    pattern: '/architectures/:id/diagrams/:diagramId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; diagramId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagrams-controller').default['destroy']>>>
    }
  }
  'architectures.diagrams.source_show': {
    methods: ["GET","HEAD"]
    pattern: '/architectures/:id/diagrams/:diagramId/source'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; diagramId: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').showDiagramSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagram-source-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagram-source-controller').default['show']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.diagrams.source_update': {
    methods: ["PUT"]
    pattern: '/architectures/:id/diagrams/:diagramId/source'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').updateDiagramSourceInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; diagramId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').updateDiagramSourceInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagram-source-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/diagram-source-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.sharing.show': {
    methods: ["GET","HEAD"]
    pattern: '/architectures/:id/sharing'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['show']>>>
    }
  }
  'architectures.sharing.update': {
    methods: ["PUT"]
    pattern: '/architectures/:id/sharing'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/sharing/validators/sharing-input').updateSharingInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/sharing/validators/sharing-input').updateSharingInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.sharing.regenerate_link': {
    methods: ["POST"]
    pattern: '/architectures/:id/sharing/regenerate-link'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['regenerateLink']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['regenerateLink']>>>
    }
  }
  'architectures.sharing.regenerate_code': {
    methods: ["POST"]
    pattern: '/architectures/:id/sharing/regenerate-code'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['regenerateCode']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/sharing-controller').default['regenerateCode']>>>
    }
  }
  'architectures.milestones.index': {
    methods: ["GET","HEAD"]
    pattern: '/architectures/:id/milestones'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/milestones/validators/milestones-input').listMilestonesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.milestones.store': {
    methods: ["POST"]
    pattern: '/architectures/:id/milestones'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/milestones/validators/milestones-input').createMilestoneInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/milestones/validators/milestones-input').createMilestoneInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.milestones.show': {
    methods: ["GET","HEAD"]
    pattern: '/architectures/:id/milestones/:milestoneId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; milestoneId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['show']>>>
    }
  }
  'architectures.milestones.destroy': {
    methods: ["DELETE"]
    pattern: '/architectures/:id/milestones/:milestoneId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; milestoneId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/milestones/controllers/milestones-controller').default['destroy']>>>
    }
  }
  'architectures.milestones.restore': {
    methods: ["POST"]
    pattern: '/architectures/:id/milestones/:milestoneId/restore'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; milestoneId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/milestones/controllers/restore-milestone-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/milestones/controllers/restore-milestone-controller').default['handle']>>>
    }
  }
  'mcp': {
    methods: ["GET","POST","DELETE"]
    pattern: '/mcp'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/mcp/controllers/mcp-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/mcp/controllers/mcp-controller').default['handle']>>>
    }
  }
  'assistant.conversations.index': {
    methods: ["GET","HEAD"]
    pattern: '/assistant/conversations'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: ExtractQueryForGet<InferInput<(typeof import('#app/assistant/validators/assistant-input').listConversationsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['index']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.conversations.store': {
    methods: ["POST"]
    pattern: '/assistant/conversations'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').createConversationInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').createConversationInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.conversations.show': {
    methods: ["GET","HEAD"]
    pattern: '/assistant/conversations/:conversationId'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['show']>>>
    }
  }
  'assistant.conversations.update': {
    methods: ["PATCH"]
    pattern: '/assistant/conversations/:conversationId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').renameConversationInput)>>
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').renameConversationInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.conversations.destroy': {
    methods: ["DELETE"]
    pattern: '/assistant/conversations/:conversationId'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['destroy']>>>
    }
  }
  'assistant.conversations.continue': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/continue'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').continueConversationInput)>>
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').continueConversationInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['continue']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-conversations-controller').default['continue']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.files.store': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/files'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').attachFileInput)>>
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').attachFileInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-files-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-files-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.sandbox.commands.run': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/sandbox/commands'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').sandboxCommandInput)>>
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').sandboxCommandInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-sandbox-controller').default['run']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-sandbox-controller').default['run']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.messages.store': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/messages'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').chatInput)>>
      paramsTuple: [ParamValue]
      params: { conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').chatInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['chat']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['chat']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.messages.destroy': {
    methods: ["DELETE"]
    pattern: '/assistant/conversations/:conversationId/messages/:messageId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { conversationId: ParamValue; messageId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['destroy']>>>
    }
  }
  'assistant.proposals.settle': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/messages/:messageId/proposals/settle'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').settleProposalsInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { conversationId: ParamValue; messageId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').settleProposalsInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-proposals-controller').default['settle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-proposals-controller').default['settle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'assistant.actions.accept': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/messages/:messageId/actions/:index/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { conversationId: ParamValue; messageId: ParamValue; index: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-actions-controller').default['accept']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-actions-controller').default['accept']>>>
    }
  }
  'assistant.actions.reject': {
    methods: ["POST"]
    pattern: '/assistant/conversations/:conversationId/messages/:messageId/actions/:index/reject'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue]
      params: { conversationId: ParamValue; messageId: ParamValue; index: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-actions-controller').default['reject']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-actions-controller').default['reject']>>>
    }
  }
  'architectures.assistant.messages.store': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/messages'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').askAssistantInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').askAssistantInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.assistant.readings.store': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/readings'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').readingInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').readingInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['read']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['read']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.assistant.context': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/context'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/assistant/validators/assistant-input').assistantContextInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/assistant/validators/assistant-input').assistantContextInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['context']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-messages-controller').default['context']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'architectures.assistant.changes.accept': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/messages/:messageId/changes/:index/accept'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue; messageId: ParamValue; index: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['accept']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['accept']>>>
    }
  }
  'architectures.assistant.changes.reject': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/messages/:messageId/changes/:index/reject'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue; messageId: ParamValue; index: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['reject']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['reject']>>>
    }
  }
  'architectures.assistant.changes.undo': {
    methods: ["POST"]
    pattern: '/architectures/:id/assistant/conversations/:conversationId/messages/:messageId/changes/:index/undo'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue, ParamValue, ParamValue]
      params: { id: ParamValue; conversationId: ParamValue; messageId: ParamValue; index: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['undo']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/assistant/controllers/assistant-changes-controller').default['undo']>>>
    }
  }
  'model.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-controller').default['show']>>>
    }
  }
  'model.elements.store': {
    methods: ["POST"]
    pattern: '/projects/:id/model/elements'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').createElementInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').createElementInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.elements.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/elements/:elementId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['show']>>>
    }
  }
  'model.elements.impact': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/elements/:elementId/impact'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['impact']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['impact']>>>
    }
  }
  'model.elements.update': {
    methods: ["PATCH"]
    pattern: '/projects/:id/model/elements/:elementId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').updateElementInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').updateElementInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.elements.key_update': {
    methods: ["PUT"]
    pattern: '/projects/:id/model/elements/:elementId/key'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').updateElementKeyInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').updateElementKeyInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['updateKey']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['updateKey']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.elements.destroy': {
    methods: ["DELETE"]
    pattern: '/projects/:id/model/elements/:elementId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-elements-controller').default['destroy']>>>
    }
  }
  'model.relations.store': {
    methods: ["POST"]
    pattern: '/projects/:id/model/relations'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').createRelationInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').createRelationInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.relations.impact': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/relations/:relationId/impact'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; relationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['impact']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['impact']>>>
    }
  }
  'model.relations.update': {
    methods: ["PATCH"]
    pattern: '/projects/:id/model/relations/:relationId'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').updateRelationInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; relationId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').updateRelationInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.relations.destroy': {
    methods: ["DELETE"]
    pattern: '/projects/:id/model/relations/:relationId'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; relationId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-relations-controller').default['destroy']>>>
    }
  }
  'model.code_links.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/elements/:elementId/code-links'
    types: {
      body: {}
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['show']>>>
    }
  }
  'model.code_links.update': {
    methods: ["PUT"]
    pattern: '/projects/:id/model/elements/:elementId/code-links'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-input').putCodeLinksInput)>>
      paramsTuple: [ParamValue, ParamValue]
      params: { id: ParamValue; elementId: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-input').putCodeLinksInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.code_candidates': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/code-candidates'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQueryForGet<InferInput<(typeof import('#app/model/validators/model-input').codeCandidatesInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['candidates']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['candidates']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.code_link_suggestions': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/code-link-suggestions'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['suggestions']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-code-links-controller').default['suggestions']>>>
    }
  }
  'model.adoption.show': {
    methods: ["GET","HEAD"]
    pattern: '/projects/:id/model/adoption'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['show']>>>
    }
  }
  'model.adoption.items.store': {
    methods: ["POST"]
    pattern: '/projects/:id/model/adoption/items'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/model/validators/model-adoption-input').adoptionItemInput)>>
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/model/validators/model-adoption-input').adoptionItemInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['storeItem']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['storeItem']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'model.adoption.link': {
    methods: ["POST"]
    pattern: '/architectures/:id/model-link'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['link']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/model/controllers/model-adoption-controller').default['link']>>>
    }
  }
  'uml.validate': {
    methods: ["POST"]
    pattern: '/uml/validate'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').validateDiagramInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/diagrams/validators/diagrams-input').validateDiagramInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/diagrams/controllers/validate-diagram-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/diagrams/controllers/validate-diagram-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'shared.show': {
    methods: ["GET","HEAD"]
    pattern: '/shared/:token'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/shared-architecture-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/shared-architecture-controller').default['show']>>>
    }
  }
  'shared.unlock': {
    methods: ["POST"]
    pattern: '/shared/:token/unlock'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/sharing/validators/sharing-input').unlockSharedInput)>>
      paramsTuple: [ParamValue]
      params: { token: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/sharing/validators/sharing-input').unlockSharedInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/sharing/controllers/shared-architecture-controller').default['unlock']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/sharing/controllers/shared-architecture-controller').default['unlock']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'account.update_profile': {
    methods: ["PATCH"]
    pattern: '/account'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/account/validators/account-input').updateProfileInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/account/validators/account-input').updateProfileInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/update-profile-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/update-profile-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'account.change_password': {
    methods: ["PUT"]
    pattern: '/account/password'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/account/validators/account-input').changePasswordInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/account/validators/account-input').changePasswordInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/change-password-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/change-password-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'account.destroy': {
    methods: ["DELETE"]
    pattern: '/account'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/account/validators/account-input').deleteAccountInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/account/validators/account-input').deleteAccountInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/delete-account-controller').default['handle']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/delete-account-controller').default['handle']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'account.avatar_show': {
    methods: ["GET","HEAD"]
    pattern: '/account/avatar'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['show']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['show']>>>
    }
  }
  'account.avatar_update': {
    methods: ["POST"]
    pattern: '/account/avatar'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['update']>>>
    }
  }
  'account.avatar_destroy': {
    methods: ["DELETE"]
    pattern: '/account/avatar'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/account/controllers/avatar-controller').default['destroy']>>>
    }
  }
  'account.deprecated_calls.index': {
    methods: ["GET","HEAD"]
    pattern: '/account/deprecated-calls'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/deprecated-calls/controllers/deprecated-calls-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/deprecated-calls/controllers/deprecated-calls-controller').default['index']>>>
    }
  }
  'account.api_tokens.index': {
    methods: ["GET","HEAD"]
    pattern: '/account/api-tokens'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['index']>>>
    }
  }
  'account.api_tokens.store': {
    methods: ["POST"]
    pattern: '/account/api-tokens'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/api-tokens/validators/api-tokens-input').createApiTokenInput)>>
      paramsTuple: []
      params: {}
      query: ExtractQuery<InferInput<(typeof import('#app/api-tokens/validators/api-tokens-input').createApiTokenInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['store']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['store']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
  'account.api_tokens.destroy': {
    methods: ["DELETE"]
    pattern: '/account/api-tokens/:id'
    types: {
      body: {}
      paramsTuple: [ParamValue]
      params: { id: ParamValue }
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['destroy']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/api-tokens/controllers/api-tokens-controller').default['destroy']>>>
    }
  }
  'features.index': {
    methods: ["GET","HEAD"]
    pattern: '/features'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/features-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/features-controller').default['index']>>>
    }
  }
  'admin.feature_flags.index': {
    methods: ["GET","HEAD"]
    pattern: '/admin/feature-flags'
    types: {
      body: {}
      paramsTuple: []
      params: {}
      query: {}
      response: ExtractResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/admin-feature-flags-controller').default['index']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/admin-feature-flags-controller').default['index']>>>
    }
  }
  'admin.feature_flags.update': {
    methods: ["PUT"]
    pattern: '/admin/feature-flags/:key'
    types: {
      body: ExtractBody<InferInput<(typeof import('#app/feature-flags/validators/feature-flags-input').updateFeatureFlagInput)>>
      paramsTuple: [ParamValue]
      params: { key: ParamValue }
      query: ExtractQuery<InferInput<(typeof import('#app/feature-flags/validators/feature-flags-input').updateFeatureFlagInput)>>
      response: ExtractResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/admin-feature-flags-controller').default['update']>>>
      errorResponse: ExtractErrorResponse<Awaited<ReturnType<import('#app/feature-flags/controllers/admin-feature-flags-controller').default['update']>>> | { status: 422; response: { errors: SimpleError[] } }
    }
  }
}
