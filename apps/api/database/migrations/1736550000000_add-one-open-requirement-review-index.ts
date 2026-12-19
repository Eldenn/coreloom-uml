import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A project reviews its requirements in one session at a time: at most one session not ended per
 * project. Openings are serialized per project (`openReview`, an advisory lock) and end the open
 * one first; this index makes the database refuse anything that would still get through.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(
      'create unique index requirement_reviews_one_open_per_project on requirement_reviews (project_id) where ended_at is null',
    )
  }

  async down() {
    this.schema.raw('drop index if exists requirement_reviews_one_open_per_project')
  }
}
