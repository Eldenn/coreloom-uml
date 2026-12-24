/* eslint-disable prettier/prettier */
import type { routes } from './index.ts'

export interface ApiDefinition {
  health: typeof routes['health']
  auth: {
    register: typeof routes['auth.register']
    options: typeof routes['auth.options']
    login: typeof routes['auth.login']
    logout: typeof routes['auth.logout']
    me: typeof routes['auth.me']
    forgotPassword: typeof routes['auth.forgot_password']
    resetPassword: typeof routes['auth.reset_password']
    verifyEmail: typeof routes['auth.verify_email']
    resendVerification: typeof routes['auth.resend_verification']
  }
  cliLogins: {
    start: typeof routes['cli_logins.start']
    collect: typeof routes['cli_logins.collect']
    show: typeof routes['cli_logins.show']
    answer: typeof routes['cli_logins.answer']
  }
  users: {
    show: typeof routes['users.show']
  }
  projects: {
    index: typeof routes['projects.index']
    store: typeof routes['projects.store']
    show: typeof routes['projects.show']
    update: typeof routes['projects.update']
    destroy: typeof routes['projects.destroy']
    agentConfig: {
      generations: {
        latest: typeof routes['projects.agent_config.generations.latest']
      }
      update: typeof routes['projects.agent_config.update']
    }
    codeMaps: {
      index: typeof routes['projects.code_maps.index']
      conformance: typeof routes['projects.code_maps.conformance']
      store: typeof routes['projects.code_maps.store']
      github: typeof routes['projects.code_maps.github']
      follow: {
        show: typeof routes['projects.code_maps.follow.show']
        destroy: typeof routes['projects.code_maps.follow.destroy']
      }
    }
    requirements: {
      index: typeof routes['projects.requirements.index']
      store: typeof routes['projects.requirements.store']
      extractions: {
        store: typeof routes['projects.requirements.extractions.store']
      }
      status: typeof routes['projects.requirements.status']
    }
    decisions: {
      index: typeof routes['projects.decisions.index']
      store: typeof routes['projects.decisions.store']
    }
    designReview: {
      show: typeof routes['projects.design_review.show']
    }
    requirementCodeLinks: {
      index: typeof routes['projects.requirement_code_links.index']
    }
    requirementReviews: {
      estimate: typeof routes['projects.requirement_reviews.estimate']
      ruleModules: typeof routes['projects.requirement_reviews.rule_modules']
    }
    requirementVerdicts: {
      index: typeof routes['projects.requirement_verdicts.index']
    }
    verdictRuns: {
      store: typeof routes['projects.verdict_runs.store']
    }
    codeRuleRuns: {
      store: typeof routes['projects.code_rule_runs.store']
    }
    codeRuleProposals: {
      index: typeof routes['projects.code_rule_proposals.index']
      destroyAll: typeof routes['projects.code_rule_proposals.destroy_all']
      acceptMany: typeof routes['projects.code_rule_proposals.accept_many']
      destroyMany: typeof routes['projects.code_rule_proposals.destroy_many']
    }
    aiRuns: {
      index: typeof routes['projects.ai_runs.index']
    }
    webhooks: {
      index: typeof routes['projects.webhooks.index']
      store: typeof routes['projects.webhooks.store']
      update: typeof routes['projects.webhooks.update']
      destroy: typeof routes['projects.webhooks.destroy']
      secret: typeof routes['projects.webhooks.secret']
      ping: typeof routes['projects.webhooks.ping']
      deliveries: {
        index: typeof routes['projects.webhooks.deliveries.index']
        resend: typeof routes['projects.webhooks.deliveries.resend']
      }
    }
    proposals: {
      index: typeof routes['projects.proposals.index']
      count: typeof routes['projects.proposals.count']
    }
    codeReviews: {
      index: typeof routes['projects.code_reviews.index']
    }
  }
  codeMaps: {
    show: typeof routes['code_maps.show']
    destroy: typeof routes['code_maps.destroy']
    links: {
      show: typeof routes['code_maps.links.show']
      update: typeof routes['code_maps.links.update']
    }
    processes: {
      index: typeof routes['code_maps.processes.index']
      propose: typeof routes['code_maps.processes.propose']
    }
    suggestions: {
      index: typeof routes['code_maps.suggestions.index']
      store: typeof routes['code_maps.suggestions.store']
    }
    graph: {
      show: typeof routes['code_maps.graph.show']
      node: typeof routes['code_maps.graph.node']
      texts: {
        index: typeof routes['code_maps.graph.texts.index']
        store: typeof routes['code_maps.graph.texts.store']
      }
    }
    source: {
      show: typeof routes['code_maps.source.show']
    }
  }
  codeMapSuggestions: {
    update: typeof routes['code_map_suggestions.update']
    draft: typeof routes['code_map_suggestions.draft']
  }
  github: {
    connection: {
      show: typeof routes['github.connection.show']
      start: typeof routes['github.connection.start']
      store: typeof routes['github.connection.store']
      destroy: typeof routes['github.connection.destroy']
    }
    agentConnection: {
      show: typeof routes['github.agent_connection.show']
      start: typeof routes['github.agent_connection.start']
      store: typeof routes['github.agent_connection.store']
      repositories: typeof routes['github.agent_connection.repositories']
      destroy: typeof routes['github.agent_connection.destroy']
    }
    agentToken: typeof routes['github.agent_token']
    webhook: typeof routes['github.webhook']
  }
  admin: {
    githubApp: {
      show: typeof routes['admin.github_app.show']
      start: typeof routes['admin.github_app.start']
      store: typeof routes['admin.github_app.store']
      destroy: typeof routes['admin.github_app.destroy']
    }
    webSearch: {
      show: typeof routes['admin.web_search.show']
      update: typeof routes['admin.web_search.update']
      destroy: typeof routes['admin.web_search.destroy']
    }
    conventionEvals: {
      show: typeof routes['admin.convention_evals.show']
      update: typeof routes['admin.convention_evals.update']
    }
    tools: {
      index: typeof routes['admin.tools.index']
      refresh: typeof routes['admin.tools.refresh']
      update: typeof routes['admin.tools.update']
    }
    toolVersions: {
      update: typeof routes['admin.tool_versions.update']
    }
    skillVersions: {
      index: typeof routes['admin.skill_versions.index']
      store: typeof routes['admin.skill_versions.store']
      scans: typeof routes['admin.skill_versions.scans']
      scan: typeof routes['admin.skill_versions.scan']
      modelReview: typeof routes['admin.skill_versions.model_review']
      show: typeof routes['admin.skill_versions.show']
      update: typeof routes['admin.skill_versions.update']
    }
    skills: {
      refresh: typeof routes['admin.skills.refresh']
      update: typeof routes['admin.skills.update']
      topics: typeof routes['admin.skills.topics']
    }
    skillAffinityReviews: {
      index: typeof routes['admin.skill_affinity_reviews.index']
      update: typeof routes['admin.skill_affinity_reviews.update']
    }
    jobs: {
      index: typeof routes['admin.jobs.index']
    }
    tasks: {
      index: typeof routes['admin.tasks.index']
      stop: typeof routes['admin.tasks.stop']
      retry: typeof routes['admin.tasks.retry']
      remove: typeof routes['admin.tasks.remove']
    }
    skillSources: {
      index: typeof routes['admin.skill_sources.index']
      store: typeof routes['admin.skill_sources.store']
      update: typeof routes['admin.skill_sources.update']
      destroy: typeof routes['admin.skill_sources.destroy']
    }
    watch: {
      sources: {
        index: typeof routes['admin.watch.sources.index']
        store: typeof routes['admin.watch.sources.store']
        update: typeof routes['admin.watch.sources.update']
        destroy: typeof routes['admin.watch.sources.destroy']
      }
      refresh: typeof routes['admin.watch.refresh']
      articles: {
        update: typeof routes['admin.watch.articles.update']
      }
      blockedSites: {
        index: typeof routes['admin.watch.blocked_sites.index']
        store: typeof routes['admin.watch.blocked_sites.store']
        destroy: typeof routes['admin.watch.blocked_sites.destroy']
      }
    }
    featureFlags: {
      index: typeof routes['admin.feature_flags.index']
      update: typeof routes['admin.feature_flags.update']
    }
  }
  requirements: {
    update: typeof routes['requirements.update']
    destroy: typeof routes['requirements.destroy']
    codeLinks: {
      proposals: {
        store: typeof routes['requirements.code_links.proposals.store']
      }
      store: typeof routes['requirements.code_links.store']
    }
  }
  decisions: {
    update: typeof routes['decisions.update']
    destroy: typeof routes['decisions.destroy']
  }
  architectures: {
    designReview: {
      store: typeof routes['architectures.design_review.store']
    }
    index: typeof routes['architectures.index']
    store: typeof routes['architectures.store']
    show: typeof routes['architectures.show']
    update: typeof routes['architectures.update']
    destroy: typeof routes['architectures.destroy']
    duplicate: typeof routes['architectures.duplicate']
    diagrams: {
      store: typeof routes['architectures.diagrams.store']
      reorder: typeof routes['architectures.diagrams.reorder']
      update: typeof routes['architectures.diagrams.update']
      destroy: typeof routes['architectures.diagrams.destroy']
      sourceShow: typeof routes['architectures.diagrams.source_show']
      sourceUpdate: typeof routes['architectures.diagrams.source_update']
    }
    sharing: {
      show: typeof routes['architectures.sharing.show']
      update: typeof routes['architectures.sharing.update']
      regenerateLink: typeof routes['architectures.sharing.regenerate_link']
      regenerateCode: typeof routes['architectures.sharing.regenerate_code']
    }
    milestones: {
      index: typeof routes['architectures.milestones.index']
      store: typeof routes['architectures.milestones.store']
      show: typeof routes['architectures.milestones.show']
      destroy: typeof routes['architectures.milestones.destroy']
      restore: typeof routes['architectures.milestones.restore']
    }
    assistant: {
      messages: {
        store: typeof routes['architectures.assistant.messages.store']
      }
      readings: {
        store: typeof routes['architectures.assistant.readings.store']
      }
      context: typeof routes['architectures.assistant.context']
      changes: {
        accept: typeof routes['architectures.assistant.changes.accept']
        reject: typeof routes['architectures.assistant.changes.reject']
        undo: typeof routes['architectures.assistant.changes.undo']
      }
    }
  }
  designFindings: {
    update: typeof routes['design_findings.update']
  }
  requirementCodeLinks: {
    update: typeof routes['requirement_code_links.update']
    destroy: typeof routes['requirement_code_links.destroy']
  }
  requirementVerdicts: {
    update: typeof routes['requirement_verdicts.update']
  }
  codeRuleProposals: {
    destroy: typeof routes['code_rule_proposals.destroy']
    accept: typeof routes['code_rule_proposals.accept']
  }
  aiRuns: {
    cancel: typeof routes['ai_runs.cancel']
  }
  proposals: {
    show: typeof routes['proposals.show']
    rejectRest: typeof routes['proposals.reject_rest']
    drafts: typeof routes['proposals.drafts']
  }
  proposalItems: {
    accept: typeof routes['proposal_items.accept']
    reject: typeof routes['proposal_items.reject']
    update: typeof routes['proposal_items.update']
    proposeAgain: typeof routes['proposal_items.propose_again']
  }
  codeReviews: {
    store: typeof routes['code_reviews.store']
    show: typeof routes['code_reviews.show']
    destroy: typeof routes['code_reviews.destroy']
    diagrams: {
      store: typeof routes['code_reviews.diagrams.store']
    }
  }
  codeReviewFindings: {
    update: typeof routes['code_review_findings.update']
  }
  codeGraphTexts: {
    update: typeof routes['code_graph_texts.update']
  }
  agentConfigs: {
    index: typeof routes['agent_configs.index']
    store: typeof routes['agent_configs.store']
    merges: {
      store: typeof routes['agent_configs.merges.store']
    }
    show: typeof routes['agent_configs.show']
    update: typeof routes['agent_configs.update']
    destroy: typeof routes['agent_configs.destroy']
    readyRules: {
      update: typeof routes['agent_configs.ready_rules.update']
    }
    skills: {
      update: typeof routes['agent_configs.skills.update']
    }
    rules: {
      store: typeof routes['agent_configs.rules.store']
      update: typeof routes['agent_configs.rules.update']
      destroy: typeof routes['agent_configs.rules.destroy']
    }
    roles: {
      suggestions: typeof routes['agent_configs.roles.suggestions']
      store: typeof routes['agent_configs.roles.store']
      update: typeof routes['agent_configs.roles.update']
      destroy: typeof routes['agent_configs.roles.destroy']
    }
    teams: {
      store: typeof routes['agent_configs.teams.store']
      update: typeof routes['agent_configs.teams.update']
      destroy: typeof routes['agent_configs.teams.destroy']
    }
    head: {
      update: typeof routes['agent_configs.head.update']
    }
    workflows: {
      store: typeof routes['agent_configs.workflows.store']
      update: typeof routes['agent_configs.workflows.update']
      destroy: typeof routes['agent_configs.workflows.destroy']
    }
    tools: {
      store: typeof routes['agent_configs.tools.store']
      update: typeof routes['agent_configs.tools.update']
      destroy: typeof routes['agent_configs.tools.destroy']
      values: {
        save: typeof routes['agent_configs.tools.values.save']
        destroy: typeof routes['agent_configs.tools.values.destroy']
      }
    }
    generations: {
      store: typeof routes['agent_configs.generations.store']
      index: typeof routes['agent_configs.generations.index']
      latest: typeof routes['agent_configs.generations.latest']
      show: typeof routes['agent_configs.generations.show']
      skillFiles: typeof routes['agent_configs.generations.skill_files']
      tools: {
        launch: typeof routes['agent_configs.generations.tools.launch']
      }
    }
    proposals: {
      store: typeof routes['agent_configs.proposals.store']
    }
    research: {
      store: typeof routes['agent_configs.research.store']
      show: typeof routes['agent_configs.research.show']
    }
    imports: {
      store: typeof routes['agent_configs.imports.store']
    }
    evals: {
      index: typeof routes['agent_configs.evals.index']
      trend: typeof routes['agent_configs.evals.trend']
      tasks: typeof routes['agent_configs.evals.tasks']
      show: typeof routes['agent_configs.evals.show']
      trials: {
        judge: typeof routes['agent_configs.evals.trials.judge']
      }
    }
  }
  llm: {
    providers: typeof routes['llm.providers']
    test: typeof routes['llm.test']
    connections: {
      openaiCodex: {
        attempts: {
          store: typeof routes['llm.connections.openai_codex.attempts.store']
          show: typeof routes['llm.connections.openai_codex.attempts.show']
        }
        destroy: typeof routes['llm.connections.openai_codex.destroy']
      }
      claudeCode: {
        login: {
          store: typeof routes['llm.connections.claude_code.login.store']
          code: typeof routes['llm.connections.claude_code.login.code']
        }
        destroy: typeof routes['llm.connections.claude_code.destroy']
      }
    }
    apiKeys: {
      save: typeof routes['llm.api_keys.save']
      destroy: typeof routes['llm.api_keys.destroy']
    }
  }
  rulePacks: {
    index: typeof routes['rule_packs.index']
  }
  rolePresets: {
    index: typeof routes['role_presets.index']
  }
  workflowTemplates: {
    store: typeof routes['workflow_templates.store']
    update: typeof routes['workflow_templates.update']
    destroy: typeof routes['workflow_templates.destroy']
    index: typeof routes['workflow_templates.index']
  }
  skills: {
    index: typeof routes['skills.index']
    stats: typeof routes['skills.stats']
    events: typeof routes['skills.events']
    show: typeof routes['skills.show']
    copy: typeof routes['skills.copy']
  }
  tools: {
    index: typeof routes['tools.index']
  }
  watch: {
    articles: {
      index: typeof routes['watch.articles.index']
    }
  }
  exports: {
    store: typeof routes['exports.store']
  }
  imports: {
    store: typeof routes['imports.store']
  }
  mcp: typeof routes['mcp']
  assistant: {
    conversations: {
      index: typeof routes['assistant.conversations.index']
      store: typeof routes['assistant.conversations.store']
      show: typeof routes['assistant.conversations.show']
      update: typeof routes['assistant.conversations.update']
      destroy: typeof routes['assistant.conversations.destroy']
      continue: typeof routes['assistant.conversations.continue']
    }
    files: {
      store: typeof routes['assistant.files.store']
    }
    sandbox: {
      commands: {
        run: typeof routes['assistant.sandbox.commands.run']
      }
    }
    messages: {
      store: typeof routes['assistant.messages.store']
      destroy: typeof routes['assistant.messages.destroy']
    }
    proposals: {
      settle: typeof routes['assistant.proposals.settle']
    }
    actions: {
      accept: typeof routes['assistant.actions.accept']
      reject: typeof routes['assistant.actions.reject']
    }
  }
  model: {
    show: typeof routes['model.show']
    elements: {
      store: typeof routes['model.elements.store']
      show: typeof routes['model.elements.show']
      impact: typeof routes['model.elements.impact']
      update: typeof routes['model.elements.update']
      keyUpdate: typeof routes['model.elements.key_update']
      destroy: typeof routes['model.elements.destroy']
    }
    relations: {
      store: typeof routes['model.relations.store']
      impact: typeof routes['model.relations.impact']
      update: typeof routes['model.relations.update']
      destroy: typeof routes['model.relations.destroy']
    }
    codeLinks: {
      show: typeof routes['model.code_links.show']
      update: typeof routes['model.code_links.update']
    }
    codeCandidates: typeof routes['model.code_candidates']
    codeLinkSuggestions: typeof routes['model.code_link_suggestions']
    adoption: {
      show: typeof routes['model.adoption.show']
      items: {
        store: typeof routes['model.adoption.items.store']
      }
      link: typeof routes['model.adoption.link']
    }
  }
  uml: {
    validate: typeof routes['uml.validate']
  }
  shared: {
    show: typeof routes['shared.show']
    unlock: typeof routes['shared.unlock']
  }
  account: {
    updateProfile: typeof routes['account.update_profile']
    changePassword: typeof routes['account.change_password']
    destroy: typeof routes['account.destroy']
    avatarShow: typeof routes['account.avatar_show']
    avatarUpdate: typeof routes['account.avatar_update']
    avatarDestroy: typeof routes['account.avatar_destroy']
    deprecatedCalls: {
      index: typeof routes['account.deprecated_calls.index']
    }
    apiTokens: {
      index: typeof routes['account.api_tokens.index']
      store: typeof routes['account.api_tokens.store']
      destroy: typeof routes['account.api_tokens.destroy']
    }
  }
  features: {
    index: typeof routes['features.index']
  }
}
