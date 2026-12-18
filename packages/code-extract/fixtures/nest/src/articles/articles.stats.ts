import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { Article } from './entities/article.entity'

/** Figures about articles, read through the data source rather than an injected repository. */
@Injectable()
export class ArticlesStats {
  constructor(private readonly dataSource: DataSource) {}

  published() {
    return this.dataSource.getRepository(Article).countBy({ status: 'published' })
  }

  async purgeDrafts() {
    const articles = this.dataSource.getRepository(Article)
    await articles.delete({ status: 'draft' })
  }
}
