import { IsInt, IsOptional, Max, Min } from 'class-validator'

export class ListArticlesDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number

  @IsOptional()
  @IsInt()
  @Max(100)
  perPage?: number
}
