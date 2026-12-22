import { registerHooks } from 'node:module'
import assert from 'node:assert/strict'
// Astro 5's adapter imports the runtime for side effects. Test its fetch handler in Node.
globalThis.caches = {}
registerHooks({
  resolve(id, context, next) {
    return id === 'cloudflare:workers'
      ? { shortCircuit: true, url: 'data:text/javascript,export{}' }
      : next(id, context)
  },
})
const { default: worker } = await import('../dist/_worker.js/index.js')
const origin = 'https://muisto.ai'
const env = { ASSETS: { fetch: async () => new Response('Missing', { status: 404 }) } }
const tasks = []
let auth = {}
const ctx = {
  waitUntil(p) {
    tasks.push(p)
  },
  passThroughOnException() {},
}
async function check(path, status, body, site = origin) {
  const r = await worker.fetch(
    new Request(
      origin + path,
      body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: site, ...auth },
            body: JSON.stringify(body),
          }
        : {},
    ),
    env,
    ctx,
  )
  const text = await r.text()
  console.log(path, r.status)
  assert.equal(r.status, status, text.slice(0, 100))
  return text
}
await check('/api/admin', 401)
await check('/studio/archive/', 401)
await check('/api/admin', 401, { action: 'purge' })
await check('/api/memories', 403, { body: 'example' }, 'https://example.org')
await check('/api/contact', 413, { body: 'x'.repeat(25000) })
await check('/api/auth', 403)
await check('/archive', 503)
await check('/archive/m/missing/', 503)
Object.assign(env, {
  SUPABASE_URL: 'https://test.invalid',
  SUPABASE_ANON_KEY: 'test',
  SUPABASE_SERVICE_KEY: 'demo',
  RATE_SECRET: 'test',
})
let state = 'published'
const markers = []
env.WITHDRAWALS = { head: async () => true, put: async (key) => markers.push(key) }
globalThis.fetch = async (url) => {
  const u = new URL(String(url))
  assert.equal(u.host, 'test.invalid')
  const path = u.pathname.split('/').pop()
  if (path === 'consume_limit') return Response.json(true)
  if (path === 'donate') return Response.json('created')
  if (path === 'erase_memory') {
    assert.deepEqual(markers, ['removed/sample'])
    state = 'removed'
    return Response.json(true)
  }
  if (path === 'receipts')
    return Response.json([{ memory_id: 'sample', memories: { state, public_id: 'example' } }])
  if (path === 'memories')
    return Response.json(
      state === 'published'
        ? [{ public_id: 'example', body: 'Memory on display', published_at: '2026-06-13' }]
        : [],
      { headers: { 'content-range': '0-0/1' } },
    )
  throw Error(path)
}
const body = { consent: true, ai: false, body: 'My bit of history', digest: '1'.repeat(64) }
await check('/api/memories', 422, { ...body, consent: false })
await check('/api/memories', 422, { ...body, year: '1999x' })
await check('/api/memories', 201, body)
assert.match(await check('/archive', 200), /Memory on display/)
await check('/archive/m/example/', 200)
const code = 'MUISTO' + '-ABCDE'.repeat(6)
await check('/api/receipt', 200, { code })
await check('/api/withdraw', 200, { code })
await check('/archive/m/example/', 404)
const { generateKeyPair, SignJWT, exportJWK } = await import('jose')
const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = await exportJWK(publicKey)
Object.assign(env, {
  ACCESS_ISSUER: 'https://test.cloudflareaccess.com',
  ACCESS_AUD: 'studio',
  EDITOR_EMAIL: 'staff@example.org',
})
const jwt = await new SignJWT({ email: env.EDITOR_EMAIL })
  .setProtectedHeader({ alg: 'RS256', kid: 'local' })
  .setSubject('staff')
  .setIssuer(env.ACCESS_ISSUER)
  .setAudience(env.ACCESS_AUD)
  .setExpirationTime('5m')
  .sign(privateKey)
auth = { 'Cf-Access-Jwt-Assertion': jwt }
const original = globalThis.fetch
let keyRequests = 0
const mail = []
globalThis.fetch = async (url, options) => {
  const u = new URL(String(url))
  if (u.hostname === 'test.cloudflareaccess.com') {
    keyRequests++
    return Response.json({ keys: [{ ...jwk, kid: 'local' }] })
  }
  if (u.hostname === 'api.resend.com') return new Promise((done) => mail.push(done))
  if (u.pathname.endsWith('/contact_messages')) return new Response(null, { status: 201 })
  return original(url, options)
}
for (let n = 0; n < 2; n++)
  await check('/api/admin', 422, {
    action: 'unexpected',
    id: '11111111-1111-1111-1111-111111111111',
    version: 1,
  })
assert.equal(keyRequests, 1)
env.RESEND_API_KEY = 'local'
env.NOTIFY_EMAIL = 'staff@example.org'
const start = tasks.length
await check('/api/contact', 201, { email: 'visitor@example.org', body: 'Hello' })
await check('/api/memories', 201, body)
assert.equal(mail.length, 2)
assert.ok(tasks.length >= start + 2)
mail.forEach((done) => done(new Response('sent')))
await Promise.all(tasks)
console.log('PASS signed editor requests, cached keys, validation and deferred mail')
