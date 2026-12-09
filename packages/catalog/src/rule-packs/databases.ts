import type { RulePack } from '../schemas.ts'

/**
 * Databases: ready-made rules, one group per slot. Never reuse a removed rule id within
 * its slot, and bump `CATALOG_VERSION` on any change to a rule, a label or a line.
 */
export const databases: RulePack = {
  id: 'databases',
  title: {
    en: 'Databases',
    fr: 'Bases de données',
  },
  description: {
    en: 'How your back end reaches its databases: access layer, migrations, transactions and concurrent writes, queries and indexes, other stores, replicas, partitioning, connections and the tests that run against them.',
    fr: 'Comment votre back-end accède à ses bases de données : couche d’accès, migrations, transactions et écritures concurrentes, requêtes et index, autres stockages, réplicas, partitionnement, connexions et les tests qui tournent dessus.',
  },
  sections: ['Database'],
  groups: [
    {
      slot: 'database.access',
      section: 'Database',
      label: {
        en: 'The database is reached through:',
        fr: 'La base de données est lue et écrite avec :',
      },
      pick: 'one',
      rules: [
        {
          id: 'orm',
          label: {
            en: 'An ORM',
            fr: 'Un ORM',
          },
          lines: [
            'Read and write the database through the project’s ORM models; drop to raw SQL only when the ORM cannot express the query, and say so.',
          ],
        },
        {
          id: 'query-builder',
          label: {
            en: 'A query builder',
            fr: 'Un query builder',
          },
          lines: ['Write queries with the project’s query builder; do not add an ORM.'],
        },
        {
          id: 'raw-sql',
          label: {
            en: 'Hand-written SQL',
            fr: 'Du SQL écrit à la main',
          },
          lines: [
            'Write SQL by hand, always with bound parameters; do not add an ORM or a query builder.',
          ],
        },
      ],
      lines: ['Never build a query by concatenating values into it.'],
    },
    {
      slot: 'database.migrations',
      section: 'Database',
      label: {
        en: 'When a change needs a new table or column, the assistant:',
        fr: "Quand un changement demande une nouvelle table ou colonne, l'assistant :",
      },
      pick: 'one',
      rules: [
        {
          id: 'write',
          label: {
            en: 'Writes the migration',
            fr: 'Écrit la migration',
          },
          lines: [
            'Change the schema only through a new migration file; never edit a migration that has already run, and never run migrations against a shared database.',
          ],
        },
        {
          id: 'ask',
          label: {
            en: 'Asks me first',
            fr: 'Me demande d’abord',
          },
          lines: [
            'Ask before any schema change; once agreed, write a new migration file and never edit one that has already run.',
          ],
        },
        {
          id: 'never',
          noAutomaticSuggestion: true,
          label: {
            en: 'Never touches the schema',
            fr: 'Ne touche jamais au schéma',
          },
          lines: [
            'Do not change the database schema or write migrations; describe the change that is needed and stop.',
          ],
        },
      ],
    },
    {
      slot: 'database.layering',
      section: 'Database',
      label: {
        en: 'Database queries stay out of route handlers and controllers.',
        fr: 'Les requêtes à la base de données restent hors des gestionnaires de route et des contrôleurs.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Keep database queries in services or repositories; a route handler or controller never queries the database itself.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'A route handler may query the database directly for a simple read or write; do not add a layer only to wrap one query.',
          ],
        },
      ],
    },
    {
      slot: 'database.transactions',
      section: 'Database',
      label: {
        en: 'A write that touches several rows or tables always runs in one transaction.',
        fr: 'Une écriture qui touche plusieurs lignes ou tables passe toujours par une seule transaction.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Wrap every operation that writes more than one row or table in one transaction, through the project’s transaction helper; keep it short, and never await an HTTP call or any other slow outside call inside it.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'Use a transaction only where a partial write would leave wrong data; do not wrap single statements or reads.',
          ],
        },
      ],
    },
    {
      slot: 'database.concurrent-writes',
      section: 'Database',
      label: {
        en: 'When two requests may change the same row (stock, balance, quota), the code uses:',
        fr: 'Quand deux requêtes peuvent modifier la même ligne (stock, solde, quota), le code utilise :',
      },
      pick: 'one',
      rules: [
        {
          id: 'atomic-update',
          label: {
            en: 'One conditional `UPDATE` (`… WHERE available > 0`)',
            fr: 'Un seul `UPDATE` conditionnel (`… WHERE available > 0`)',
          },
          lines: [
            'Never read a value and write it back: change it in one conditional `UPDATE ... WHERE` that states the condition, and treat zero affected rows as the refusal.',
          ],
        },
        {
          id: 'row-lock',
          label: {
            en: '`SELECT … FOR UPDATE` in a transaction',
            fr: '`SELECT … FOR UPDATE` dans une transaction',
          },
          lines: [
            'Before changing a row from a value read earlier, lock it with `SELECT ... FOR UPDATE` in the same transaction; always lock rows in the same order to avoid deadlocks.',
          ],
        },
        {
          id: 'version-column',
          label: {
            en: 'A version column (optimistic locking)',
            fr: 'Une colonne de version (verrouillage optimiste)',
          },
          lines: [
            'Guard concurrent changes with the version column: update `WHERE version = <the one read>`, increment it, and answer a conflict (409) when no row was changed.',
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
            'Guard concurrent changes to the same row with {value}; never read a value and write it back unguarded.',
          ],
        },
      ],
    },
    {
      slot: 'database.query-rules',
      section: 'Database',
      label: {
        en: 'In database code, the assistant always:',
        fr: 'Dans le code de base de données, l’assistant, toujours :',
      },
      pick: 'many',
      rules: [
        {
          id: 'no-n-plus-one',
          label: {
            en: 'Avoids one query per item (N+1)',
            fr: 'Évite une requête par élément (N+1)',
          },
          lines: [
            'Never query inside a loop: load related rows with a join, an eager load or one `IN (...)` query (a batching loader in GraphQL resolvers), and check the SQL that an ORM call generates.',
          ],
        },
        {
          id: 'explicit-columns',
          label: {
            en: 'Selects only the columns it needs, with a limit',
            fr: 'Ne sélectionne que les colonnes utiles, avec une limite',
          },
          lines: [
            'Select the columns the code uses, never `SELECT *` on a wide table, and bound every list query with a limit.',
          ],
        },
        {
          id: 'indexes',
          label: {
            en: 'Adds the index a new query needs',
            fr: 'Ajoute l’index dont une nouvelle requête a besoin',
          },
          lines: [
            'When a new query filters, joins or sorts on a column of a table that can grow, add the matching index in the same change, and index every foreign key; do not add an index that no query uses.',
          ],
        },
        {
          id: 'constraints',
          label: {
            en: 'Enforces integrity with constraints in the schema',
            fr: 'Garantit l’intégrité par des contraintes dans le schéma',
          },
          lines: [
            'Enforce integrity in the schema, not only in code: `NOT NULL`, unique, foreign key and check constraints; store each fact once, and denormalize only where a measurement justifies it.',
          ],
        },
        {
          id: 'online-migrations',
          label: {
            en: 'Writes migrations that run without blocking a live table',
            fr: 'Écrit des migrations qui s’exécutent sans bloquer une table en service',
          },
          lines: [
            'Write migrations that run on a live database next to the previous code: create an index with `CONCURRENTLY`, add a column as nullable then backfill in batches, and drop a column one release after the code stops using it.',
          ],
        },
      ],
    },
    {
      slot: 'database.other-stores',
      section: 'Database',
      label: {
        en: 'Besides the main database, the project stores data in:',
        fr: 'En plus de la base principale, le projet stocke des données dans :',
      },
      pick: 'many',
      rules: [
        {
          id: 'key-value',
          label: {
            en: 'A key-value store (Redis, DynamoDB…)',
            fr: 'Une base clé-valeur (Redis, DynamoDB…)',
          },
          lines: [
            'The key-value store holds data read by key only (sessions, counters, quotas): name keys with the existing prefixes, set an expiry on anything temporary, and never scan keys (`KEYS`) in application code.',
          ],
        },
        {
          id: 'document',
          label: {
            en: 'A document database (MongoDB…)',
            fr: 'Une base de documents (MongoDB…)',
          },
          lines: [
            'Model documents after the queries that read them: embed what is read together, do not spread one aggregate over collections joined by id in code, and validate a document’s shape when writing it.',
          ],
        },
        {
          id: 'search',
          label: {
            en: 'A search engine (Elasticsearch, OpenSearch…)',
            fr: 'Un moteur de recherche (Elasticsearch, OpenSearch…)',
          },
          lines: [
            'The search engine is a copy, never the source of truth: write to the main database first, update the index from a job or an event, and keep reindexing from the database possible.',
          ],
        },
        {
          id: 'time-series',
          label: {
            en: 'A time series database (TimescaleDB, InfluxDB…)',
            fr: 'Une base de séries temporelles (TimescaleDB, InfluxDB…)',
          },
          lines: [
            'Timestamped measurements go to the time series store: append, never update in place, always query with a time range, and rely on its retention rules to delete old data.',
          ],
        },
        {
          id: 'analytics',
          label: {
            en: 'An analytical database (ClickHouse…)',
            fr: 'Une base analytique (ClickHouse…)',
          },
          lines: [
            'Aggregates over large volumes run on the analytical database, fed by batches of inserts: never run such a query on the transactional database from a request, and never write single rows or transactions to the analytical one.',
          ],
        },
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Nothing else',
            fr: 'Rien d’autre',
          },
          alone: true,
          lines: [
            'The main database is the only store: do not introduce another database, a cache or a search engine unasked; first show the access pattern that the main database cannot serve.',
          ],
        },
      ],
    },
    {
      slot: 'database.json-columns',
      section: 'Database',
      label: {
        en: 'I prefer typed columns and tables to JSON columns.',
        fr: 'Je préfère des colonnes et des tables typées à des colonnes JSON.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Model data with typed columns and tables; use a JSON column only for data that is stored and returned whole, never filtered, joined or constrained.',
          ],
        },
        {
          id: 'disagree',
          lines: [
            'A JSON column is fine for data whose shape varies; validate its shape with a schema when writing it, and index the keys that are queried.',
          ],
        },
      ],
    },
    {
      slot: 'database.read-replicas',
      section: 'Database',
      label: {
        en: 'Reads go to:',
        fr: 'Les lectures vont sur :',
      },
      pick: 'one',
      rules: [
        {
          id: 'primary',
          noAutomaticSuggestion: true,
          label: {
            en: 'The primary only',
            fr: 'Le primaire seulement',
          },
          lines: [
            'There is one database connection for reads and writes: do not add read/write splitting unasked.',
          ],
        },
        {
          id: 'replicas',
          label: {
            en: 'Read replicas, when a little lag is acceptable',
            fr: 'Des réplicas de lecture, quand un léger retard est acceptable',
          },
          lines: [
            'Send only reads that tolerate lag to the read replica connection; read from the primary inside a transaction and right after a write, so that a user always sees what they just changed.',
          ],
        },
      ],
    },
    {
      slot: 'database.table-splitting',
      section: 'Database',
      label: {
        en: 'Large tables are:',
        fr: 'Les grosses tables sont :',
      },
      pick: 'one',
      rules: [
        {
          id: 'none',
          noAutomaticSuggestion: true,
          label: {
            en: 'Neither partitioned nor sharded',
            fr: 'Ni partitionnées ni shardées',
          },
          lines: [
            'Tables are neither partitioned nor sharded: do not introduce either unasked; propose it with the table size and the query that needs it.',
          ],
        },
        {
          id: 'partitioned',
          label: {
            en: 'Partitioned (by date, by tenant…)',
            fr: 'Partitionnées (par date, par client…)',
          },
          lines: [
            'Some tables are partitioned: always filter on the partition key so that only the needed partitions are read, and remove old data by dropping a partition, never with a bulk `DELETE`.',
          ],
        },
        {
          id: 'sharded',
          label: {
            en: 'Sharded across several databases',
            fr: 'Shardées sur plusieurs bases',
          },
          lines: [
            'Data is sharded: every query carries the shard key, no join or transaction crosses shards, a row’s shard key never changes, and a new table states its shard key before any code is written.',
          ],
        },
      ],
    },
    {
      slot: 'database.connections',
      section: 'Database',
      label: {
        en: 'Every query goes through one shared connection pool.',
        fr: 'Chaque requête SQL passe par un seul pool de connexions partagé.',
      },
      pick: 'one',
      rules: [
        {
          id: 'agree',
          lines: [
            'Take database connections from the shared pool only and release them on every path (`finally`, or the ORM’s own handling); never open a connection per request, hold one across a slow call, or raise the pool size to hide a slow query.',
          ],
        },
        {
          id: 'disagree',
          noAutomaticSuggestion: true,
          lines: [
            'Connection handling is left to the platform (serverless driver, external pooler): do not add a pool or change connection settings unasked.',
          ],
        },
      ],
    },
    {
      slot: 'backend.database-tests',
      section: 'Testing',
      label: {
        en: 'Tests that touch the database run against:',
        fr: 'Les tests qui touchent la base de données tournent sur :',
      },
      pick: 'one',
      rules: [
        {
          id: 'real',
          label: {
            en: 'A real database (container or test instance)',
            fr: 'Une vraie base (conteneur ou instance de test)',
          },
          lines: [
            'Test database code against the real test database, never a mock: run the migrations, isolate each test (transaction rollback or truncation), and create the rows a test needs in the test itself.',
          ],
        },
        {
          id: 'substitute',
          label: {
            en: 'An in-memory substitute (SQLite, pg-mem…)',
            fr: 'Un substitut en mémoire (SQLite, pg-mem…)',
          },
          lines: [
            'Tests run on an in-memory substitute of the database: keep queries within what it supports, and say when a query uses a feature only the real database has, since the tests cannot prove it.',
          ],
        },
        {
          id: 'mocks',
          label: {
            en: 'Mocks of the data layer',
            fr: 'Des mocks de la couche de données',
          },
          lines: [
            'Tests mock the data layer: mock at the repository or service boundary, never the driver, and say that SQL and migrations are not covered when a change touches them.',
          ],
        },
      ],
    },
  ],
}
