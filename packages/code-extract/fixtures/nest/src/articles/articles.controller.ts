import * as common from '@nestjs/common'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ArticlesService } from './articles.service'
import { CreateArticleDto } from './dto/create-article.dto'
import { ListArticlesDto } from './dto/list-articles.dto'

@common.Controller({ path: ['articles', 'posts'] })
export class ArticlesController {
  constructor(private readonly articlesService: ArticlesService) {}

  @common.Get()
  list(@common.Query() query: ListArticlesDto) {
    return this.articlesService.list(query)
  }

  @common.Post()
  @common.UseGuards(new JwtAuthGuard())
  create(@common.Req() request: { user: { id: string } }, @common.Body() input: CreateArticleDto) {
    return this.articlesService.create(request.user.id, input)
  }
}
