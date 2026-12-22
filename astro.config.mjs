import { defineConfig } from 'astro/config'
import cloudflare from '@astrojs/cloudflare'
import sitemap from '@astrojs/sitemap'
export default defineConfig({
  site: 'https://muisto.ai',
  adapter: cloudflare({ imageService:'compile',platformProxy: { enabled: false } }),
  integrations: [sitemap({ filter: (p) => !p.includes('/studio/') && !p.includes('/archive/manage') })],
})
