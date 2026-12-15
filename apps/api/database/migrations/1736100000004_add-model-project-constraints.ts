import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Makes the database itself refuse a parent, a relation end or a code link that names an element
 * of another project, behind the check of `app/model/services/model-writes.ts`: every reference to
 * an element becomes a foreign key on `(project_id, element id)`. The `ON DELETE` behaviours stay:
 * deleting a parent empties only `parent_id` (the column-list form of `SET NULL`, Postgres 15 and
 * later), deleting an element deletes its relations and code links. A reference whose element id
 * is null (an element without a parent) is not checked, as before.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('model_elements', (table) => {
      table.unique(['project_id', 'id'], { indexName: 'model_elements_project_id_id_unique' })
      table.dropForeign(['parent_id'])
    })
    this.schema.alterTable('model_relations', (table) => {
      table.dropForeign(['from_id'])
      table.dropForeign(['to_id'])
    })
    this.schema.alterTable('model_element_code_links', (table) => {
      table.dropForeign(['model_element_id'])
    })
    this.schema.raw(`
      ALTER TABLE model_elements
        ADD CONSTRAINT model_elements_project_parent_foreign
        FOREIGN KEY (project_id, parent_id) REFERENCES model_elements (project_id, id)
        ON DELETE SET NULL (parent_id)
    `)
    this.schema.raw(`
      ALTER TABLE model_relations
        ADD CONSTRAINT model_relations_project_from_foreign
        FOREIGN KEY (project_id, from_id) REFERENCES model_elements (project_id, id)
        ON DELETE CASCADE,
        ADD CONSTRAINT model_relations_project_to_foreign
        FOREIGN KEY (project_id, to_id) REFERENCES model_elements (project_id, id)
        ON DELETE CASCADE
    `)
    this.schema.raw(`
      ALTER TABLE model_element_code_links
        ADD CONSTRAINT model_element_code_links_project_element_foreign
        FOREIGN KEY (project_id, model_element_id) REFERENCES model_elements (project_id, id)
        ON DELETE CASCADE
    `)
  }

  async down() {
    this.schema.raw(`
      ALTER TABLE model_element_code_links
        DROP CONSTRAINT model_element_code_links_project_element_foreign
    `)
    this.schema.raw(`
      ALTER TABLE model_relations
        DROP CONSTRAINT model_relations_project_from_foreign,
        DROP CONSTRAINT model_relations_project_to_foreign
    `)
    this.schema.raw(`
      ALTER TABLE model_elements DROP CONSTRAINT model_elements_project_parent_foreign
    `)
    this.schema.alterTable('model_element_code_links', (table) => {
      table
        .foreign('model_element_id')
        .references('id')
        .inTable('model_elements')
        .onDelete('CASCADE')
    })
    this.schema.alterTable('model_relations', (table) => {
      table.foreign('from_id').references('id').inTable('model_elements').onDelete('CASCADE')
      table.foreign('to_id').references('id').inTable('model_elements').onDelete('CASCADE')
    })
    this.schema.alterTable('model_elements', (table) => {
      table.foreign('parent_id').references('id').inTable('model_elements').onDelete('SET NULL')
      table.dropUnique(['project_id', 'id'], 'model_elements_project_id_id_unique')
    })
  }
}
