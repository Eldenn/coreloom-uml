import { IsEnum, IsString, Length } from 'class-validator'
import { ArticleStatus } from '../article-status'

export class CreateArticleDto {
  @IsString()
  @Length(1, 200)
  title: string

  @IsString()
  body: string

  @IsEnum(ArticleStatus)
  status: ArticleStatus
}
