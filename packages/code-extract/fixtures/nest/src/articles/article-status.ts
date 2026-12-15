export const ArticleStatus = {
  Draft: 'draft',
  Published: 'published',
} as const

export type ArticleStatus = (typeof ArticleStatus)[keyof typeof ArticleStatus]
