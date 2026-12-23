import { defineConfig, drivers } from '@adonisjs/core/encryption'
import env from '#start/env'

/** The keys of `LLM_KEYS_ENCRYPTION_KEYS`, comma-separated; empty when it is not set. */
export const llmKeysList = (env.get('LLM_KEYS_ENCRYPTION_KEYS') ?? '')
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean)

/** The keys of `AGENT_SECRETS_ENCRYPTION_KEYS`, comma-separated; empty when it is not set. */
export const agentSecretsKeysList = (env.get('AGENT_SECRETS_ENCRYPTION_KEYS') ?? '')
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean)

/** The keys of `WEBHOOK_SECRETS_ENCRYPTION_KEYS`, comma-separated; empty when it is not set. */
export const webhookSecretsKeysList = (env.get('WEBHOOK_SECRETS_ENCRYPTION_KEYS') ?? '')
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean)

/**
 * The dedicated encrypter for every stored LLM secret (saved keys, ChatGPT tokens, Claude
 * subscriptions): separate from `APP_KEY` so rotating one never breaks the other. The first key
 * encrypts, all decrypt (rotate by prepending the new key, then re-saving). It falls back to
 * `APP_KEY` in development and test only. In production without its keys it has none, so it seals
 * and opens nothing: the API refuses to start (`start/llm-keys.ts`) and any other process fails
 * the moment it touches an LLM secret (`llmKeysProblem`), while a worker that never does (the
 * skill scanner) runs without them.
 */
const encryptionConfig = defineConfig({
  default: 'app',
  list: {
    app: drivers.aes256gcm({
      id: 'app',
      keys: [env.get('APP_KEY')],
    }),
    llmKeys: drivers.aes256gcm({
      id: 'llmk',
      keys:
        llmKeysList.length > 0
          ? llmKeysList
          : env.get('NODE_ENV') === 'production'
            ? []
            : [env.get('APP_KEY')],
    }),
    /**
     * The values of the agent tools' variables (`agent_config_tool_values`) and the owners' GitHub
     * tokens (`github_user_tokens`), separate from both keys above, rotated the same way.
     * Development and test fall back to `APP_KEY`; production without its keys has none, so
     * saving or reading a value answers 503 (`agentSecretsProblem`) while everything else runs.
     */
    agentSecrets: drivers.aes256gcm({
      id: 'agts',
      keys:
        agentSecretsKeysList.length > 0
          ? agentSecretsKeysList
          : env.get('NODE_ENV') === 'production'
            ? []
            : [env.get('APP_KEY')],
    }),
    /**
     * The secrets that sign the outbound webhooks (`webhook_endpoints`), separate from every key
     * above, rotated the same way. Development and test fall back to `APP_KEY`; production
     * without its keys has none, so every webhook route answers 503 and no delivery is sent
     * (`webhookSecretsProblem`) while everything else runs.
     */
    webhookSecrets: drivers.aes256gcm({
      id: 'whks',
      keys:
        webhookSecretsKeysList.length > 0
          ? webhookSecretsKeysList
          : env.get('NODE_ENV') === 'production'
            ? []
            : [env.get('APP_KEY')],
    }),
  },
})

export default encryptionConfig
