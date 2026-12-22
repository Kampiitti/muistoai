import { defineCollection, z } from 'astro:content'
import { glob } from 'astro/loaders'
export const collections = {
  posts: defineCollection({
    loader: glob({ pattern: '**/*.md', base: './src/content/posts' }),
    schema: z.object({
      title: z.string(),
      pubDate: z.coerce.date(),
      tag: z.string(),
      excerpt: z.string(),
      draft: z.boolean().default(false),
    }),
  }),
}
