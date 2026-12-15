import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import type { Repository } from 'typeorm'
import type { CreateArticleDto } from './dto/create-article.dto'
import type { ListArticlesDto } from './dto/list-articles.dto'
import { Article } from './entities/article.entity'

@Injectable()
export class ArticlesService {
  constructor(@InjectRepository(Article) private readonly articles: Repository<Article>) {}

  list(query: ListArticlesDto) {
    const perPage = query.perPage ?? 20
    return this.articles.find({ skip: ((query.page ?? 1) - 1) * perPage, take: perPage })
  }

  create(authorId: string, input: CreateArticleDto) {
    return this.articles.save(this.articles.create({ ...input, author: { id: authorId } }))
  }
}
