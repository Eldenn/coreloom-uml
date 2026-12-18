import type AgentConfig from '#app/agent-configs/models/agent-config'
import type Project from '#app/projects/models/project'

/** The projects that follow a configuration, in id order, loaded on it (`config.projects`). */
export async function linkedProjects(config: AgentConfig): Promise<Project[]> {
  await config.load('projects', (query) => query.orderBy('id', 'asc'))
  return config.projects
}
