import type { RulePack } from '../schemas.ts'

/**
 * Back end: Node.js API: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const backendNode: RulePack = {
  id: 'backend-node',
  title: {
    en: 'Back end: Node.js API',
    fr: 'Back : API Node.js',
  },
  description: {
    en: 'How your Node.js back end speaks HTTP, designs its API, handles errors and logs, caches, runs background work, and is tested, run and observed.',
    fr: 'Comment votre back-end Node.js parle HTTP, conçoit son API, gère les erreurs et les logs, met en cache, exécute le travail en arrière-plan, et est testé, exécuté et observé.',
  },
  sections: ['API', 'Errors and logging', 'HTTP and caching', 'Runtime and operations'],
  groups: [
    {
      slot: 'backend.service-shape',
      section: 'Architecture',
      label: {
        en: 'The back end is:',
        fr: 'Le back-end est :',
      },
      pick: 'one',
      rules: [
        {
          id: 'monolith',
          label: {
            en: 'One application (a modular monolith)',
            fr: 'Une seule application (un monolithe modulaire)',
          },
          lines: [
            'The back end is one modular monolith: add code to the module that owns the domain, call another module only through its public interface, and never propose a new service or a message bus for what a function call does.',
          ],
        },
        {
          id: 'microservices',
          label: {
            en: 'Several services, each with its own data',
            fr: 'Plusieurs services, chacun avec ses données',
          },
          lines: [
            'Each service owns its data: never read or write another service’s tables, go through its API or its events, treat every such call as able to fail or time out, and do not add a new service unasked.',
          ],
        },
        {
          id: 'serverless',
          label: {
            en: 'Functions run on demand (serverless)',
            fr: 'Des fonctions exécutées à la demande (serverless)',
          },
          lines: [
            'Code runs as short-lived functions: keep startup light, create clients outside the handler, hold no state in memory between invocations, and hand to a queue any work that may pass the time limit.',
          ],
        },
      ],
    },
    {
      slot: 'backend.stateless',
      section: 'Architecture',
      label: {
        en: 'A process keeps nothing in memory or on its disk that another instance would need.',
        fr: 'Un processus ne garde rien en mémoire ni sur son disque dont une autre instance aurait besoin.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Keep processes stateless: no session, counter, lock, scheduled timer or uploaded file in process memory or on the local disk that another instance would need; put shared state in the database, the shared cache or object storage.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'A single instance runs, so state in process memory is acceptable; mark it with a comment so that it can be moved when a second instance is added.',
          ],
        },
      ],
    },
    {
      slot: 'backend.performance-work',
      section: 'Working style',
      label: {
        en: 'A performance change starts from a measurement, never from intuition.',
        fr: 'Un changement de performance part d’une mesure, jamais d’une intuition.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Do not optimise by intuition: measure first (CPU profile, event loop lag, query plan, p99 latency rather than the average), change one thing, and report the numbers before and after.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Write the faster version directly when the cost is obvious; a measurement is only needed before a change that makes the code harder to read.',
          ],
        },
      ],
    },
    {
      slot: 'api.style',
      section: 'API',
      label: {
        en: 'The API is:',
        fr: "L'API est :",
      },
      pick: 'one',
      rules: [
        {
          id: 'rest',
          label: {
            en: 'REST',
            fr: 'REST',
          },
          lines: [
            'The API is REST: model resources with plural nouns, use HTTP methods and status codes for what they mean, and keep the error body shape the same everywhere.',
          ],
        },
        {
          id: 'graphql',
          label: {
            en: 'GraphQL',
            fr: 'GraphQL',
          },
          lines: [
            'The API is GraphQL: extend the existing schema and resolvers; do not add REST endpoints next to it.',
          ],
        },
        {
          id: 'rpc',
          label: {
            en: 'RPC (tRPC, gRPC…)',
            fr: 'RPC (tRPC, gRPC…)',
          },
          lines: [
            'The API is RPC: add a typed procedure next to the existing ones; do not add REST endpoints next to it.',
          ],
        },
        {
          id: 'other',
          label: {
            en: 'Something else',
            fr: 'Autre chose',
          },
          input: true,
          lines: [
            'The API style is {value}; follow the existing endpoints and do not introduce another style.',
          ],
        },
      ],
    },
    {
      slot: 'api.compatibility',
      section: 'API',
      label: {
        en: 'A released endpoint never changes shape: a breaking change means a new version.',
        fr: 'Un endpoint publié ne change jamais de forme : un changement cassant passe par une nouvelle version.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Never rename, remove or retype a field of an existing endpoint; add an optional field or a new version instead.',
          ],
        },
        {
          id: 'disagree',
          lines: ['An endpoint may change shape when every caller is updated in the same change.'],
        },
      ],
    },
    {
      slot: 'api.validation',
      section: 'API',
      label: {
        en: 'Request inputs are validated at the boundary with:',
        fr: 'Les entrées des requêtes sont validées à la frontière avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'zod',
          label: {
            en: 'Zod',
            fr: 'Zod',
          },
          lines: [],
        },
        {
          id: 'vinejs',
          label: {
            en: 'VineJS',
            fr: 'VineJS',
          },
          lines: [],
        },
        {
          id: 'valibot',
          label: {
            en: 'Valibot',
            fr: 'Valibot',
          },
          lines: [],
        },
        {
          id: 'joi',
          label: {
            en: 'Joi',
            fr: 'Joi',
          },
          lines: [],
        },
        {
          id: 'class-validator',
          label: {
            en: 'class-validator',
            fr: 'class-validator',
          },
          lines: [],
        },
        {
          id: 'other',
          label: {
            en: 'Something else',
            fr: 'Autre chose',
          },
          input: true,
          lines: [],
        },
      ],
      lines: [
        'Validate every request body, query and parameter at the boundary with {value} before using it; past the boundary, rely on the validated types instead of checking again.',
      ],
    },
    {
      slot: 'api.pagination',
      section: 'API',
      label: {
        en: 'List endpoints are paginated with:',
        fr: 'Les endpoints de liste sont paginés avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'offset',
          label: {
            en: 'A page number and a page size',
            fr: 'Un numéro de page et une taille de page',
          },
          lines: [
            'Paginate every list endpoint with a page number and a page size, with a default and a maximum page size, a stable sort order, and the same response envelope as the existing lists.',
          ],
        },
        {
          id: 'cursor',
          label: {
            en: 'A cursor (keyset)',
            fr: 'Un curseur (keyset)',
          },
          lines: [
            'Paginate every list endpoint with an opaque cursor over a unique, indexed sort key (keyset), with a maximum page size; never use `OFFSET` on a table that grows.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: lists are returned whole',
            fr: 'Rien : les listes sont renvoyées entières',
          },
          lines: [
            'Lists are returned whole: do not add pagination unasked, but say when a new list has no upper bound.',
          ],
        },
      ],
    },
    {
      slot: 'api.versioning',
      section: 'API',
      label: {
        en: 'The API version is carried by:',
        fr: 'La version de l’API est portée par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'url',
          label: {
            en: 'The URL (`/v1/…`)',
            fr: 'L’URL (`/v1/…`)',
          },
          lines: [
            'Put every new route under the current version prefix (`/v1/...`); a breaking change goes under a new prefix, and the old one keeps working until its removal is announced.',
          ],
        },
        {
          id: 'header',
          label: {
            en: 'A header or a media type',
            fr: 'Un en-tête ou un type de média',
          },
          lines: [
            'The API version comes from a request header: read it through the existing helper, treat a missing one as the existing routes do, and never put a version in a URL.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: there is one version',
            fr: 'Rien : il n’y a qu’une version',
          },
          lines: ['The API has one version: do not add a version prefix or header unasked.'],
        },
      ],
    },
    {
      slot: 'api.contract',
      section: 'API',
      label: {
        en: 'The API is described by:',
        fr: 'L’API est décrite par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'design-first',
          label: {
            en: 'An OpenAPI (or schema) file written before the code',
            fr: 'Un fichier OpenAPI (ou un schéma) écrit avant le code',
          },
          lines: [
            'The API description is written first: change the OpenAPI or schema file before the code, then make the code match it, with every status code and error shape the endpoint can return.',
          ],
        },
        {
          id: 'generated',
          label: {
            en: 'A description generated from the code',
            fr: 'Une description générée depuis le code',
          },
          lines: [
            'The API description is generated from the code: keep the route schemas and types it reads complete, regenerate it with the project’s command after any change to a route, and never edit the generated file by hand.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'No formal description',
            fr: 'Aucune description formelle',
          },
          lines: [
            'There is no formal API description: do not add one unasked; document a new or changed endpoint where the existing ones are documented.',
          ],
        },
      ],
    },
    {
      slot: 'api.webhooks',
      section: 'API',
      label: {
        en: 'Webhooks: the back end',
        fr: 'Webhooks : le back-end',
      },
      pick: 'many',
      rules: [
        {
          id: 'sends',
          label: {
            en: 'Sends some to its users',
            fr: 'En envoie à ses utilisateurs',
          },
          lines: [
            'Send a webhook from a background job, never inside the request: sign the payload, retry with backoff, and include an event id so that the receiver can ignore a duplicate.',
          ],
        },
        {
          id: 'receives',
          label: {
            en: 'Receives some from other services',
            fr: 'En reçoit d’autres services',
          },
          lines: [
            'On an incoming webhook, verify the signature over the raw body before parsing it, answer 2xx fast and do the work in a job, and ignore an event id that was already handled.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Neither sends nor receives any',
            fr: 'N’en envoie ni n’en reçoit',
          },
          alone: true,
          lines: ['The back end neither sends nor receives webhooks: do not add any unasked.'],
        },
      ],
    },
    {
      slot: 'errors.handling',
      section: 'Errors and logging',
      label: {
        en: 'Errors are handled:',
        fr: 'Les erreurs sont gérées :',
      },
      pick: 'one',
      rules: [
        {
          id: 'central-handler',
          label: {
            en: 'By throwing typed errors that one central handler turns into responses',
            fr: 'En levant des erreurs typées qu’un gestionnaire central transforme en réponses',
          },
          lines: [
            'Throw the project’s typed errors and let the central error handler build the response; do not catch an error only to answer from a route handler.',
          ],
        },
        {
          id: 'result-values',
          label: {
            en: 'By returning result values, without throwing',
            fr: 'En retournant des valeurs de résultat, sans lever d’exception',
          },
          lines: [
            'Return expected failures as result values and handle both cases at the call site; throw only for programming errors.',
          ],
        },
        {
          id: 'local',
          label: {
            en: 'In each route handler',
            fr: 'Dans chaque gestionnaire de route',
          },
          lines: [
            'Handle errors in the route handler that can answer them, with the same error body shape as the other handlers.',
          ],
        },
      ],
      lines: ['Never swallow an error: handle it, or let it propagate with its cause.'],
    },
    {
      slot: 'logging.style',
      section: 'Errors and logging',
      label: {
        en: 'The code logs with:',
        fr: 'Le code journalise avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'structured',
          label: {
            en: 'A structured logger (pino, winston…)',
            fr: 'Un logger structuré (pino, winston…)',
          },
          lines: [
            'Log through the project’s logger, with a message and structured fields; never leave a `console.log` in the code.',
          ],
        },
        {
          id: 'console',
          label: {
            en: '`console`',
            fr: '`console`',
          },
          lines: ['Log with `console`; do not add a logging library.'],
        },
      ],
    },
    {
      slot: 'logging.sensitive-data',
      section: 'Errors and logging',
      label: {
        en: 'Logs never contain secrets, tokens or personal data, even while debugging.',
        fr: 'Les logs ne contiennent jamais de secrets, de jetons ni de données personnelles, même pour déboguer.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Never log secrets, tokens, passwords, request bodies or personal data, at any level; log identifiers instead.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Request payloads may be logged at debug level in development; never log credentials or tokens.',
          ],
        },
      ],
    },
    {
      slot: 'backend.outbound-http',
      section: 'HTTP and caching',
      label: {
        en: 'Outbound HTTP calls are made with:',
        fr: 'Les appels HTTP sortants sont faits avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'shared-client',
          label: {
            en: 'A shared client of the project (timeouts, retries, headers)',
            fr: 'Un client partagé du projet (délais, relances, en-têtes)',
          },
          lines: [
            'Make outbound HTTP calls through the project’s shared client, which sets timeouts, keep-alive and headers; never call `fetch` or build another client next to it.',
          ],
        },
        {
          id: 'fetch',
          label: {
            en: 'The built-in `fetch`',
            fr: 'Le `fetch` natif',
          },
          lines: [
            'Make outbound HTTP calls with the built-in `fetch`, each with `AbortSignal.timeout(...)`, and check `response.ok` before reading the body; do not add an HTTP client library.',
          ],
        },
        {
          id: 'other',
          label: {
            en: 'Another library',
            fr: 'Une autre bibliothèque',
          },
          input: true,
          lines: [
            'Make outbound HTTP calls with {value}, as the existing calls do; do not add another HTTP client.',
          ],
        },
      ],
      lines: [
        'Give every outbound call an explicit timeout and reuse one client per remote host so that connections stay alive; never create a client per request.',
      ],
    },
    {
      slot: 'backend.reverse-proxy',
      section: 'HTTP and caching',
      label: {
        en: 'In production, the Node.js process is:',
        fr: 'En production, le processus Node.js est :',
      },
      pick: 'one',
      rules: [
        {
          id: 'behind-proxy',
          label: {
            en: 'Behind a reverse proxy or load balancer that ends TLS',
            fr: 'Derrière un reverse proxy ou un load balancer qui termine le TLS',
          },
          lines: [
            'A reverse proxy ends TLS in front of the app: listen on plain HTTP, read the client address and scheme through the framework’s trusted-proxy setting, never from `X-Forwarded-*` headers by hand, and leave TLS, compression and static files to the proxy.',
          ],
        },
        {
          id: 'direct',
          label: {
            en: 'Exposed directly, and ends TLS itself',
            fr: 'Exposé directement, et termine lui-même le TLS',
          },
          lines: [
            'The process is exposed directly: it ends TLS itself, redirects HTTP to HTTPS, sends `Strict-Transport-Security`, and never trusts `X-Forwarded-*` headers.',
          ],
        },
      ],
    },
    {
      slot: 'api.status-codes',
      section: 'HTTP and caching',
      label: {
        en: 'The API answers with the precise status code, never 200 or 400 for everything.',
        fr: 'L’API répond avec le code de statut précis, jamais 200 ou 400 pour tout.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Answer with the precise status: 201 for a creation, 204 for an empty success, 401 when the caller is not authenticated, 403 when authenticated but not allowed, 404 for a missing resource, 409 for a conflict; never 200 with an error in the body.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Keep to the status codes the existing endpoints already return; do not introduce a new one without asking.',
          ],
        },
      ],
    },
    {
      slot: 'api.idempotency',
      section: 'HTTP and caching',
      label: {
        en: 'A write that a client may retry is made safe by:',
        fr: 'Une écriture qu’un client peut rejouer est rendue sûre par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'idempotency-key',
          label: {
            en: 'An `Idempotency-Key` header on POST',
            fr: 'Un en-tête `Idempotency-Key` sur les POST',
          },
          lines: [
            'A POST that creates or charges something accepts an `Idempotency-Key` header: store the key with the result, and answer a repeated key with the first result instead of doing the work twice.',
          ],
        },
        {
          id: 'natural',
          label: {
            en: 'Idempotent methods and unique constraints only (PUT, DELETE, upsert)',
            fr: 'Des méthodes idempotentes et des contraintes d’unicité seulement (PUT, DELETE, upsert)',
          },
          lines: [
            'Make retried writes safe by design: PUT replaces and DELETE removes, so repeating them leaves the same state; give a creation a client-chosen id or a unique constraint rather than a store of idempotency keys.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: a retry may repeat the effect',
            fr: 'Rien : un rejeu peut répéter l’effet',
          },
          lines: [
            'Writes are not protected against retries: do not add an idempotency mechanism unasked, but say when a new POST would be harmful to repeat.',
          ],
        },
      ],
      lines: ['GET, HEAD and OPTIONS never change state: never put a write behind a GET.'],
    },
    {
      slot: 'api.http-caching',
      section: 'HTTP and caching',
      label: {
        en: 'GET responses state how they may be cached (`Cache-Control`, `ETag`).',
        fr: 'Les réponses aux GET disent comment elles peuvent être mises en cache (`Cache-Control`, `ETag`).',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Set `Cache-Control` on every GET response: `public, max-age` only when the answer is the same for every caller, `private` or `no-store` for anything tied to a user or a token, and an `ETag` answered with 304 where clients revalidate.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Do not add caching headers or ETags unasked: responses are not meant to be cached by clients or by a CDN.',
          ],
        },
      ],
    },
    {
      slot: 'backend.cache-store',
      section: 'HTTP and caching',
      label: {
        en: 'On the server, computed or fetched data is cached in:',
        fr: 'Côté serveur, les données calculées ou récupérées sont mises en cache dans :',
      },
      pick: 'one',
      rules: [
        {
          id: 'shared',
          label: {
            en: 'A shared cache (Redis, Memcached…)',
            fr: 'Un cache partagé (Redis, Memcached…)',
          },
          lines: [
            'Cache through the project’s cache helper on the shared store: a namespaced key that includes everything the value depends on (tenant, user, locale, version), a TTL on every entry, and a working path when the cache is down.',
          ],
        },
        {
          id: 'memory',
          label: {
            en: 'The memory of each process',
            fr: 'La mémoire de chaque processus',
          },
          lines: [
            'Cache in process memory only small, nearly static data, with a size bound and a TTL: each instance has its own copy, so never cache there what must be the same on every instance.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing',
            fr: 'Rien',
          },
          lines: [
            'There is no server-side cache: do not add one unasked; fix the slow query or call first, and propose a cache together with its invalidation rule.',
          ],
        },
      ],
    },
    {
      slot: 'backend.cache-invalidation',
      section: 'HTTP and caching',
      label: {
        en: 'A cached value is refreshed by:',
        fr: 'Une valeur en cache est rafraîchie par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'ttl',
          label: {
            en: 'Expiry only (TTL)',
            fr: 'L’expiration seulement (TTL)',
          },
          lines: [
            'Cached values expire by TTL only: choose the TTL from how stale the value may be, add 10 to 20 % of random jitter so that keys do not expire together, and never cache what must be exact (permissions, balances).',
          ],
        },
        {
          id: 'purge',
          label: {
            en: 'Deleting the key when the data is written',
            fr: 'La suppression de la clé à l’écriture de la donnée',
          },
          lines: [
            'Delete the cache key in the code path that writes the data, after the write is committed, and keep a TTL as a safety net; a new cached read comes with the list of writes that purge it.',
          ],
        },
        {
          id: 'versioned',
          label: {
            en: 'A version in the key',
            fr: 'Une version dans la clé',
          },
          lines: [
            'Put the data’s version in the cache key and bump it on write, so that stale entries are never read and simply expire; keep a TTL on every entry.',
          ],
        },
      ],
      lines: [
        'When a hot key is missing, let one caller recompute it while the others wait or get the stale value; never let every request recompute it at once.',
      ],
    },
    {
      slot: 'backend.cpu-work',
      section: 'Runtime and operations',
      label: {
        en: 'CPU-heavy work (image processing, large parsing, bulk hashing) runs:',
        fr: 'Le travail lourd en CPU (traitement d’images, gros parsing, hachage en masse) tourne :',
      },
      pick: 'one',
      rules: [
        {
          id: 'worker-threads',
          label: {
            en: 'In worker threads',
            fr: 'Dans des worker threads',
          },
          lines: [
            'Run CPU-heavy work in the project’s worker threads, never on the event loop: no synchronous loop over large data, and no `*Sync` call from `fs`, `crypto` or `zlib` in a request handler.',
          ],
        },
        {
          id: 'jobs',
          label: {
            en: 'In a background job, outside the API process',
            fr: 'Dans une tâche de fond, hors du processus de l’API',
          },
          lines: [
            'Hand CPU-heavy work to a background job: the API process never runs it on the event loop, and never calls a `*Sync` function of `fs`, `crypto` or `zlib` in a request handler.',
          ],
        },
        {
          id: 'other-service',
          label: {
            en: 'In another service',
            fr: 'Dans un autre service',
          },
          lines: [
            'CPU-heavy work belongs to the service built for it: call that service from the API, and never run such work on the event loop here.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nowhere: the API only does I/O',
            fr: 'Nulle part : l’API ne fait que des entrées-sorties',
          },
          lines: [
            'The API only does I/O: when a change would add CPU-heavy work to a request, stop and say so instead of running it on the event loop.',
          ],
        },
      ],
    },
    {
      slot: 'backend.container-image',
      section: 'Runtime and operations',
      label: {
        en: 'The service is built into a container image:',
        fr: 'Le service est construit en image de conteneur :',
      },
      pick: 'one',
      rules: [
        {
          id: 'dockerfile',
          label: {
            en: 'From a Dockerfile in this repository',
            fr: 'À partir d’un Dockerfile de ce dépôt',
          },
          lines: [
            'Keep the Dockerfile multi-stage, on a base image pinned to an exact version: install from the lockfile, copy only the build output and production dependencies into the last stage, run as a non-root user, and keep secrets out of every layer.',
            'Run one process per container, and do not let Node.js be PID 1 without an init process (`--init`, tini): it must receive `SIGTERM` and reap child processes.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'No: the platform builds or runs it',
            fr: 'Non : la plateforme le construit ou l’exécute',
          },
          lines: [
            'No container image is built here: do not add a Dockerfile or a Compose file unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.configuration',
      section: 'Runtime and operations',
      label: {
        en: 'All configuration comes from environment variables, validated at startup.',
        fr: 'Toute la configuration vient de variables d’environnement, validées au démarrage.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Read configuration from environment variables only, through the one module that validates them at startup; never read `process.env` elsewhere, never hard-code a URL, a port or a credential, and add each new variable to the example env file.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Configuration lives in the project’s configuration files: follow them, and do not move settings to environment variables unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.graceful-shutdown',
      section: 'Runtime and operations',
      label: {
        en: 'On `SIGTERM`, the process finishes what is in flight before it exits.',
        fr: 'Sur `SIGTERM`, le processus termine ce qui est en cours avant de s’arrêter.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Keep shutdown clean: on `SIGTERM`, stop accepting connections, finish in-flight requests and jobs within the grace period, then close pools and exit; register every new long-lived resource (server, worker, timer, connection) in that shutdown path.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Do not add signal handling: the process may be stopped at any time, so keep every operation safe to interrupt and to run again.',
          ],
        },
      ],
    },
    {
      slot: 'backend.background-jobs',
      section: 'Runtime and operations',
      label: {
        en: 'Work that does not fit in a request runs on:',
        fr: 'Le travail qui ne tient pas dans une requête passe par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'job-queue',
          label: {
            en: 'A job queue (BullMQ, pg-boss…)',
            fr: 'Une file de tâches (BullMQ, pg-boss…)',
          },
          lines: [
            'Slow work runs on the job queue: enqueue from the request with a small payload of ids, make each handler safe to run twice, set a number of attempts with backoff, and never do slow work in the request itself.',
          ],
        },
        {
          id: 'broker',
          label: {
            en: 'A message broker (RabbitMQ, SQS…)',
            fr: 'Un broker de messages (RabbitMQ, SQS…)',
          },
          lines: [
            'Work goes through the message broker: acknowledge a message only after its work is committed, make every consumer safe to run twice, and send repeated failures to a dead-letter queue instead of requeueing forever.',
          ],
        },
        {
          id: 'event-log',
          label: {
            en: 'An event log (Kafka…)',
            fr: 'Un journal d’événements (Kafka…)',
          },
          lines: [
            'Events go through a partitioned log: pick the key whose events must stay ordered, since order holds within a partition only, make consumers safe to replay, and change an event’s schema by adding fields only.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: everything runs in the request',
            fr: 'Rien : tout s’exécute dans la requête',
          },
          lines: [
            'There is no queue: do not add a broker or a job library unasked; keep work in the request short, and say when a change needs work that cannot fit in it.',
          ],
        },
        {
          id: 'other',
          label: {
            en: 'Something else',
            fr: 'Autre chose',
          },
          input: true,
          lines: [
            'Work outside the request runs on {value}: follow the existing producers and consumers, and make every handler safe to run twice.',
          ],
        },
      ],
    },
    {
      slot: 'backend.realtime',
      section: 'Runtime and operations',
      label: {
        en: 'Updates are pushed to clients with:',
        fr: 'Les mises à jour sont poussées aux clients par :',
      },
      pick: 'one',
      rules: [
        {
          id: 'sse',
          label: {
            en: 'Server-Sent Events',
            fr: 'Server-Sent Events',
          },
          lines: [
            'Push updates with Server-Sent Events: send an `id` with each event so that a client resumes with `Last-Event-ID`, send a heartbeat comment, free the listener when the connection closes, and do not add WebSockets for a one-way stream.',
          ],
        },
        {
          id: 'websockets',
          label: {
            en: 'WebSockets',
            fr: 'WebSockets',
          },
          lines: [
            'Push updates over the existing WebSocket layer: authenticate at the handshake, validate every incoming message, free listeners on close, and publish through the shared channel, not process memory, so that every instance reaches its clients.',
          ],
        },
        {
          id: 'polling',
          label: {
            en: 'Polling by the client',
            fr: 'Une interrogation régulière par le client',
          },
          lines: [
            'Clients poll for updates: keep the polled endpoint cheap (an ETag and 304, or a `since` parameter), and do not add Server-Sent Events or WebSockets unasked.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing: there is no live update',
            fr: 'Rien : pas de mise à jour en direct',
          },
          lines: [
            'There is no live update channel: do not add Server-Sent Events, WebSockets or polling unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.load-protections',
      section: 'Runtime and operations',
      label: {
        en: 'Under load, or when a dependency fails, the code:',
        fr: 'Sous la charge, ou quand une dépendance tombe, le code :',
      },
      pick: 'many',
      rules: [
        {
          id: 'retries',
          label: {
            en: 'Retries with backoff, idempotent calls only',
            fr: 'Relance avec un délai croissant, les appels idempotents seulement',
          },
          lines: [
            'Retry a failed call to a dependency only when it is idempotent, with exponential backoff, jitter and a small cap on attempts; honor `Retry-After`, and never retry a 4xx other than 429.',
          ],
        },
        {
          id: 'circuit-breaker',
          label: {
            en: 'Cuts calls to a failing dependency (circuit breaker)',
            fr: 'Coupe les appels vers une dépendance en échec (circuit breaker)',
          },
          lines: [
            'Call unreliable dependencies through the project’s circuit breaker, with a short timeout, so that a slow dependency fails fast instead of holding connections; do not write a second breaker.',
          ],
        },
        {
          id: 'bounded',
          label: {
            en: 'Bounds queues and concurrency, and refuses the rest',
            fr: 'Borne les files et la concurrence, et refuse le reste',
          },
          lines: [
            'Bound everything that can pile up: a maximum length on queues and buffers, a concurrency limit on parallel work (no unbounded `Promise.all` over input-sized lists), a request body limit, and a 429 or 503 with `Retry-After` when full.',
          ],
        },
        {
          id: 'degraded',
          label: {
            en: 'Serves a degraded answer rather than an error',
            fr: 'Sert une réponse dégradée plutôt qu’une erreur',
          },
          lines: [
            'When a secondary dependency fails, keep the main path working: serve the cached or partial answer and mark it as such, and never let an optional feature fail the whole request.',
          ],
        },
      ],
    },
    {
      slot: 'backend.observability',
      section: 'Runtime and operations',
      label: {
        en: 'The service emits:',
        fr: 'Le service émet :',
      },
      pick: 'many',
      rules: [
        {
          id: 'metrics',
          label: {
            en: 'Metrics',
            fr: 'Des métriques',
          },
          lines: [
            'Instrument new endpoints, jobs and outbound calls with the existing metrics helpers (count, errors, duration as a histogram), and keep label values few and bounded: never a user id, an email or a raw URL as a label.',
          ],
        },
        {
          id: 'traces',
          label: {
            en: 'Traces (OpenTelemetry…)',
            fr: 'Des traces (OpenTelemetry…)',
          },
          lines: [
            'Let the existing tracing setup create spans: add one only around a significant unit of work, pass the context through queues and outbound calls, and never put a secret or personal data in an attribute.',
          ],
        },
        {
          id: 'correlation',
          label: {
            en: 'A request or trace id in every log line',
            fr: 'Un identifiant de requête ou de trace dans chaque ligne de log',
          },
          lines: [
            'Carry the request or trace id through every log line, job payload and outbound call of a request, with the existing context helper rather than a parameter threaded by hand.',
          ],
        },
        {
          id: 'health',
          label: {
            en: 'Health endpoints for the platform',
            fr: 'Des endpoints de santé pour la plateforme',
          },
          lines: [
            'Keep the liveness endpoint free of dependencies and let the readiness endpoint check the ones a request needs: wire any new required dependency into readiness, and keep both cheap and unauthenticated.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'None of these',
            fr: 'Rien de tout cela',
          },
          alone: true,
          lines: [
            'The service has no metrics, traces or health endpoints: do not add an observability library unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.model-calls',
      section: 'Runtime and operations',
      label: {
        en: 'A call to a language model from the back end runs:',
        fr: 'Un appel à un modèle de langage depuis le back-end s’exécute :',
      },
      pick: 'one',
      rules: [
        {
          id: 'job',
          label: {
            en: 'In a background job; the client is told when it is done',
            fr: 'Dans une tâche de fond ; le client est prévenu quand c’est fini',
          },
          lines: [
            'Call the model from a background job, never in a request handler: the request stores the task and answers at once, and the job saves the result and can be retried without repeating a side effect.',
          ],
        },
        {
          id: 'stream',
          label: {
            en: 'In the request, streamed to the client',
            fr: 'Dans la requête, en flux vers le client',
          },
          lines: [
            'Call the model in the request and stream the answer to the client as it arrives: stop the provider call when the client disconnects, and save what must be kept only once the stream has ended.',
          ],
        },
        {
          id: 'sync',
          label: {
            en: 'In the request, the client waits for the whole answer',
            fr: 'Dans la requête, le client attend la réponse entière',
          },
          lines: [
            'The model is called in the request and the client waits: set a strict timeout and a small output limit, keep the call out of any database transaction, and say when a call may last long enough to need a job.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nowhere: the back end calls no model',
            fr: 'Nulle part : le back-end n’appelle aucun modèle',
          },
          lines: [
            'The back end calls no language model: do not add a provider SDK or a model call unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.model-call-guards',
      section: 'Runtime and operations',
      label: {
        en: 'Around every call to a model, the code:',
        fr: 'Autour de chaque appel à un modèle, le code :',
      },
      pick: 'many',
      rules: [
        {
          id: 'single-client',
          label: {
            en: 'Goes through one client module, on the server',
            fr: 'Passe par un seul module client, côté serveur',
          },
          lines: [
            'Call the model provider through the project’s one client module, on the server only, with the key read from configuration: never call the provider from a handler directly, and never send the key to a client.',
          ],
        },
        {
          id: 'timeouts',
          label: {
            en: 'Sets a timeout, capped retries and a fallback',
            fr: 'Pose un délai maximal, des relances plafonnées et un repli',
          },
          lines: [
            'Treat the model provider as a slow dependency that fails: a timeout on every call, retries with backoff on rate limits and 5xx only, capped, and a fallback or a clear error for the user.',
          ],
        },
        {
          id: 'usage',
          label: {
            en: 'Bounds and records token usage',
            fr: 'Borne et enregistre la consommation de tokens',
          },
          lines: [
            'Cap the output tokens and the size of the context on every model call, record token usage per account or feature, reuse a cached answer for an identical request, and check the account’s limit before calling.',
          ],
        },
        {
          id: 'untrusted-output',
          label: {
            en: 'Treats the answer as untrusted input',
            fr: 'Traite la réponse comme une entrée non fiable',
          },
          lines: [
            'Treat a model’s answer as untrusted input: validate it against a schema before using it, never run a query, a command or a paid or destructive action from it without a server-side permission check, and escape it before display.',
          ],
        },
      ],
    },
    {
      slot: 'backend.endpoint-tests',
      section: 'Testing',
      label: {
        en: 'Every new endpoint comes with a test that calls it over HTTP.',
        fr: 'Chaque nouvel endpoint arrive avec un test qui l’appelle en HTTP.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Give every new or changed endpoint a test that calls it over HTTP: the success case, an invalid input, a call without credentials and a call on another user’s resource, each checking the status code and the body.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Test the services and business rules directly, in fast tests without network; do not add HTTP-level tests unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.lockfile',
      section: 'Tooling',
      label: {
        en: 'CI and production install exactly what the committed lockfile says.',
        fr: 'La CI et la production installent exactement ce que dit le lockfile committé.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Commit the lockfile with every dependency change, and install with the frozen-lockfile command (`npm ci`, `pnpm install --frozen-lockfile`) in CI and images; never delete or regenerate the lockfile to make an install pass.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'The lockfile may be regenerated when an install fails; say so, and list the versions that moved.',
          ],
        },
      ],
    },
    {
      slot: 'backend.module-system',
      section: 'Tooling',
      label: {
        en: 'The code runs as:',
        fr: 'Le code s’exécute en :',
      },
      pick: 'one',
      rules: [
        {
          id: 'esm',
          label: {
            en: 'ES modules',
            fr: 'Modules ES',
          },
          lines: [
            'The code runs as ES modules: use `import` and `export`, and `import.meta` in place of `__dirname`; never add `require` or `module.exports`.',
          ],
        },
        {
          id: 'commonjs',
          label: {
            en: 'CommonJS',
            fr: 'CommonJS',
          },
          lines: [
            'The code runs as CommonJS: keep the existing import style, load an ESM-only package with a dynamic `import()`, do not use top-level `await`, and do not convert the project to ES modules unasked.',
          ],
        },
      ],
    },
  ],
}
