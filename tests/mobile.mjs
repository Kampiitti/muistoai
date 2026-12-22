import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
  args: ['--disable-gpu'],
})
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 700 } })
  p.setDefaultTimeout(4500)
  let submitted,
    withdrawn = false
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  await p.route('**/*', async (r) => {
    const path = new URL(r.request().url()).pathname
    if (path === '/api/contact')
      return r.fulfill({ status: 403, contentType: 'text/html', body: '<html>Denied</html>' })
    if (path.startsWith('/api/')) {
      const data = r.request().postDataJSON()
      if (path === '/api/memories') {
        if (!submitted) {
          submitted = data
          return r.abort()
        }
        assert.deepEqual(submitted, data)
        return r.fulfill({ json: { ok: true, duplicate: true } })
      }
      assert.equal(createHash('sha256').update(data.code).digest('hex'), submitted.digest)
      if (path === '/api/withdraw') withdrawn = true
      return r.fulfill({
        json: { ok: true, state: withdrawn ? 'removed' : 'published', public_id: 'example' },
      })
    }
    const file = resolve('dist', '.' + path + (path.endsWith('/') ? 'index.html' : ''))
    if (!file.startsWith(resolve('dist') + '/')) return r.abort()
    try {
      return await r.fulfill({ path: file })
    } catch {
      return r.abort()
    }
  })
  for (const width of [320, 390, 1440]) {
    await p.setViewportSize({ width, height: 730 })
    for (const path of ['/', '/blog/', '/contact/', '/privacy/', '/archive/manage/', '/archive/new/']) {
      await p.goto('https://muisto.ai' + path)
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
        path,
      )
    }
  }
  await p.setViewportSize({ width: 320, height: 675 })
  await p.fill('textarea', 'A memory of a summer afternoon.')
  await p.check('[name=consent]')
  await p.click('#review')
  await p.waitForSelector('#code')
  const code = await p.textContent('#code')
  assert.equal(code.length, 42)
  await p.click('#edit')
  await p.fill('textarea', 'A memory of a summer afternoon in July.')
  await p.click('#review')
  await p.waitForSelector('#code')
  assert.equal(await p.textContent('#code'), code)
  await p.check('#kept')
  await p.click('#commit')
  await p.waitForFunction(() =>
    document.querySelector('#notice').textContent.includes('Keep your code'),
  )
  await p.click('#commit')
  await p.waitForFunction(() => document.querySelector('#heading').textContent === 'Memory received.')
  assert.equal(await p.textContent('#code'), code)
  assert.equal(submitted.ai, false)
  assert.equal(await p.isVisible('#code'), true)
  await p.goto('https://muisto.ai/archive/manage/')
  await p.fill('[name=code]', code)
  await p.click('form button')
  await p.click('#withdraw button')
  await p.waitForSelector('#result:has-text("Withdrawn")')
  assert(withdrawn)
  await p.goto('https://muisto.ai/contact/')
  await p.fill('[name=email]', 'test@example.org')
  await p.fill('textarea', 'Private note')
  await p.click('form button')
  await p.waitForSelector('output:has-text("could not confirm")')
  assert.equal(await p.inputValue('textarea'), 'Private note')
  assert.deepEqual(errors, [])
  const feed = readFileSync('dist/rss.xml', 'utf8')
  assert.equal(feed.match(/<item>/g).length, 1)
  assert.ok(feed.includes('Hello World'))
  console.log(
    'PASS 18 responsive page checks, lost-response retry, AI opt-out, receipt digest and withdrawal confirmation, draft exclusion from RSS',
  )
} finally {
  await browser.close()
}
