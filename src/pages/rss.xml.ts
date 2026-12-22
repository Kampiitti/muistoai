import rss from '@astrojs/rss'
import { getCollection } from 'astro:content'
export async function GET() {
  const posts = (await getCollection('posts', (p) => !p.data.draft)).sort(
    (a, b) => +b.data.pubDate - +a.data.pubDate,
  )
  return rss({
    title: 'Field notes',
    description: 'The muisto.ai journal',
    site: 'https://muisto.ai',
    items: posts.map((p) => ({
      title: p.data.title,
      description: p.data.excerpt,
      pubDate: p.data.pubDate,
      link: '/blog/' + p.id + '/',
    })),
  })
}
