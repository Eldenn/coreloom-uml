import { BaseSchema } from '@adonisjs/lucid/schema'

const BEFORE = ['performance', 'availability', 'security', 'cost', 'evolvability', 'constraint']
const AFTER = ['functional', ...BEFORE]

/** The check Postgres keeps for `table.enum('category', …)`, over these values. */
function categoryCheck(values: readonly string[]): string {
  return `ALTER TABLE requirements ADD CONSTRAINT requirements_category_check
    CHECK (category IN (${values.map((value) => `'${value}'`).join(', ')}))`
}

/**
 * Requirements take the `functional` category: a behaviour the product must have, served by code
 * rather than by an architecture decision. The categories are written out so this migration stays
 * what it was when they change. Rolling back refuses while a functional requirement exists: it is
 * the owner's data, recategorized or deleted by hand first, never dropped by a rollback.
 */
export default class extends BaseSchema {
  async up() {
    // No IF EXISTS: a constraint under another name fails here, loudly.
    this.schema.raw('ALTER TABLE requirements DROP CONSTRAINT requirements_category_check')
    this.schema.raw(categoryCheck(AFTER))
  }

  async down() {
    this.defer(async (db) => {
      const [{ total }] = await db
        .from('requirements')
        .where('category', 'functional')
        .count('* as total')
      if (Number(total) > 0)
        throw new Error(
          `${String(total)} functional requirements exist: change their category or delete them before rolling back.`,
        )
      await db.rawQuery('ALTER TABLE requirements DROP CONSTRAINT requirements_category_check')
      await db.rawQuery(categoryCheck(BEFORE))
    })
  }
}
