import { createClient } from '@supabase/supabase-js'
import { createRemoteJWKSet, jwtVerify } from 'jose'
export type Env = Record<string, any>
export const envOf = (locals: any): Env => locals?.runtime?.env ?? {}
export function database(env: Env, admin = false) {
  return createClient(env.SUPABASE_URL, admin ? env.SUPABASE_SERVICE_KEY : env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}
export const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
export const json = (status: number, data: object) =>
  Response.json(
    { ok: status < 300, ...data },
    { status, headers: { ...headers, ...(status === 429 ? { 'Retry-After': '600' } : {}) } },
  )
export const fail = (status: number, error: string) => json(status, { error })
export function result(r: any) {
  if (r.error) throw new Error('Storage unavailable')
  return r.data
}
export async function digest(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (n) => n.toString(16).padStart(2, '0')).join('')
}
const issuerKeys = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export async function editor(request: Request, env: Env) {
  try {
    const issuer = env.ACCESS_ISSUER
    const token = request.headers.get('Cf-Access-Jwt-Assertion')
    if (
      !token ||
      !env.ACCESS_AUD ||
      !env.EDITOR_EMAIL ||
      !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
    )
      return null
    let keys = issuerKeys.get(issuer)
    if (!keys) {
      keys = createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
      issuerKeys.set(issuer, keys)
    }
    const { payload } = await jwtVerify(token, keys, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub', 'email'],
    })
    return payload.email === env.EDITOR_EMAIL ? payload.sub : null
  } catch {
    return null
  }
}
export async function boundedJson(request: Request) {
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json')
    throw new Error()
  const reader = request.body.getReader(),
    chunks = new Uint8Array(24576)
  let used = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (used + value.length > chunks.length) {
      void reader.cancel()
      throw new RangeError()
    }
    chunks.set(value, used)
    used += value.length
  }
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(chunks.subarray(0, used)))
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
  return body
}
export const pageOf = (url: URL) =>
  Math.min(100000, Math.max(1, Number.parseInt(url.searchParams.get('page') || '1') || 1))
