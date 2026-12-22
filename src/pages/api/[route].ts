import type { APIRoute } from 'astro'
import {
  database,
  envOf,
  editor,
  json,
  fail,
  digest,
  result,
  boundedJson,
  pageOf,
  type Env,
} from '../../lib/server'
export const prerender = false
const unavailable = () =>
  fail(503, 'Unable to confirm the result. Check status or retry with the same receipt.')
const conflict = () => fail(409, 'This entry changed. Refresh and check its current state.')
const invalid = () => fail(422, 'Check the fields and try again.')
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const size = (s: string) => Array.from(s).length
const tabs: Record<string, [string, string, string]> = {
  pending: [
    'memories',
    'id,public_id,body,pen_name,remembered_year,state,version,submitted_at',
    'submitted_at',
  ],
  published: ['memories', 'id,public_id,body,pen_name,remembered_year,state,version', 'published_at'],
  hidden: ['memories', 'id,public_id,body,pen_name,remembered_year,state,version', 'updated_at'],
  reports: ['reports', 'id,public_id,reason,created_at', 'created_at'],
  inbox: ['contact_messages', 'id,name,email,body,read,created_at', 'created_at'],
}
export const GET: APIRoute = async ({ request, locals, params, url }) => {
  const env = envOf(locals)
  try {
    if (params.route === 'ping') {
      result(await database(env).from('memories').select('public_id').limit(1))
      return json(200, {})
    }
    if (params.route !== 'admin') return fail(404, 'Unknown route.')
    if (!(await editor(request, env))) return fail(401, 'Sign in through Cloudflare Access.')
    const tab = url.searchParams.get('tab') || 'pending',
      page = pageOf(url)
    if (!Object.hasOwn(tabs, tab)) return invalid()
    const [table, cols, sort] = tabs[tab]
    let q = database(env, true).from(table).select(cols, { count: 'exact' })
    if (table === 'memories') q = q.eq('state', tab)
    if (table === 'reports') q = q.eq('resolved', false)
    const res = await q
      .order(sort, { ascending: tab === 'pending' || tab === 'inbox' })
      .order('id')
      .range((page - 1) * 20, page * 20 - 1)
    return json(200, { rows: result(res), total: res.count, page })
  } catch {
    return unavailable()
  }
}
async function notify(env: Env, topic: string) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_EMAIL) return
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Muisto <archive@muisto.ai>',
        to: [env.NOTIFY_EMAIL],
        subject: topic,
        text: 'Review in the studio at https://muisto.ai/studio/archive/',
      }),
      signal: AbortSignal.timeout(3500),
    })
    if (!res.ok) console.warn('Notification failed', res.status)
  } catch {
    console.warn('Notification unavailable')
  }
}
export const POST: APIRoute = async ({ request, locals, params, url }) => {
  const env = envOf(locals),
    route = params.route || ''
  if (!['admin', 'memories', 'receipt', 'withdraw', 'report', 'contact'].includes(route))
    return fail(404, 'Unknown route.')
  if (
    request.headers.get('origin') !== url.origin ||
    url.origin !== (env.SITE_ORIGIN || 'https://muisto.ai')
  )
    return fail(403, 'Invalid origin.')
  const actor = route === 'admin' ? await editor(request, env) : null
  if (route === 'admin' && !actor) return fail(401, 'Sign in through Cloudflare Access.')
  function enqueue(topic: string) {
    if (!env.RESEND_API_KEY || !env.NOTIFY_EMAIL) return
    const task = notify(env, topic)
    const ctx = (locals as any).runtime?.ctx
    if (ctx?.waitUntil) ctx.waitUntil(task)
    else void task
  }
  let b: Record<string, any>
  try {
    b = await boundedJson(request)
  } catch (e) {
    return fail(e instanceof RangeError ? 413 : 400, 'Expected a small JSON request.')
  }
  try {
    const db = database(env, true)
    const rpc = async (name: string, args: object = {}) => result(await db.rpc(name, args))
    if (!actor) {
      if (!env.RATE_SECRET) throw new Error()
      const key = await digest(
        env.RATE_SECRET + '|' + route + '|' + (request.headers.get('cf-connecting-ip') || 'local'),
      )
      if (
        !(await rpc('consume_limit', {
          p_bucket: key,
          p_max: ['receipt', 'withdraw'].includes(route) ? 20 : 5,
        }))
      )
        return fail(429, 'Please wait ten minutes before trying again.')
    }
    // Write the recovery marker first. A failed second step must be retried. Never acknowledge an unlogged withdrawal.
    async function erase(id: string, proof: string | null) {
      await env.WITHDRAWALS.put('removed/' + id, JSON.stringify({ id, at: new Date().toISOString() }))
      return (await rpc('erase_memory', { p_id: id, p_digest: proof, p_actor: actor || 'donor' }))
        ? json(200, {})
        : conflict()
    }
    if (route === 'admin') {
      const id = str(b.id),
        action = str(b.action)
      if (
        !['approve', 'reject', 'withdraw', 'hide', 'restore', 'resolve', 'read', 'purge'].includes(
          action,
        )
      )
        return invalid()
      if (action === 'purge') return json(200, { count: await rpc('purge_expired') })
      if (!/^[a-f0-9-]{36}$/.test(id)) return invalid()
      if (action === 'resolve' || action === 'read') {
        const res =
          action === 'read'
            ? await db.from('contact_messages').update({ read: true }).eq('id', id).select('id')
            : await db.from('reports').update({ resolved: true }).eq('id', id).select('id')
        return result(res).length ? json(200, {}) : conflict()
      }
      if (action === 'withdraw') {
        const found = result(await db.from('memories').select('id').eq('id', id).maybeSingle())
        if (!found) return conflict()
        return await erase(id, null)
      }
      if (!Number.isInteger(b.version)) return invalid()
      return (await rpc('moderate', {
        p_id: id,
        p_action: action,
        p_version: b.version,
        p_actor: actor,
      }))
        ? json(200, {})
        : conflict()
    }
    if (route === 'withdraw' || route === 'receipt') {
      const code = str(b.code).toUpperCase()
      if (!/^MUISTO(?:-[A-Z2-9]{5}){3}(?:-[A-Z2-9]{5}){0,3}$/.test(code)) return invalid()
      const proof = await digest(code)
      const row = result(
        await db
          .from('receipts')
          .select('memory_id, memories(state, public_id)')
          .eq('code_digest', proof)
          .maybeSingle(),
      )
      if (!row?.memories) return fail(404, 'No entry matches this receipt.')
      if (route === 'withdraw') return await erase(row.memory_id, proof)
      const m = row.memories
      return json(200, { state: m.state, public_id: m.state === 'published' ? m.public_id : null })
    }
    if (str(b.website)) return invalid()
    if (route === 'report') {
      const reason = str(b.reason)
      if (size(reason) < 2 || size(reason) > 500 || !str(b.public_id)) return invalid()
      return (await rpc('file_report', { p_public: str(b.public_id), p_reason: reason }))
        ? json(200, {})
        : fail(404, 'Memory unavailable.')
    }
    const body = str(b.body).replace(/\r\n?/g, '\n'),
      name = str(b.name)
    if (route === 'contact') {
      const email = str(b.email)
      if (
        !body ||
        size(body) > 5000 ||
        size(name) > 120 ||
        email.length > 200 ||
        !/^\S+@\S+\.\S+$/.test(email)
      )
        return invalid()
      result(await db.from('contact_messages').insert({ name: name || null, email, body }))
      enqueue('New private message')
      return json(201, {})
    }
    const year = str(b.year)
    if (
      b.consent !== true ||
      typeof b.ai !== 'boolean' ||
      size(body) < 10 ||
      size(body) > 3000 ||
      size(name) > 40 ||
      !/^[a-f0-9]{64}$/.test(str(b.digest)) ||
      (year && (!/^\d{4}$/.test(year) || +year < 1900 || +year > new Date().getUTCFullYear()))
    )
      return invalid()
    if (Boolean(env.TURNSTILE_SECRET) !== Boolean(import.meta.env.PUBLIC_TURNSTILE_SITE_KEY))
      return unavailable()
    if (env.TURNSTILE_SECRET) {
      const check: any = await (
        await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
          method: 'POST',
          body: new URLSearchParams({
            secret: env.TURNSTILE_SECRET,
            response: str(b['cf-turnstile-response']),
          }),
        })
      ).json()
      if (!check.success || check.hostname !== url.hostname)
        return fail(422, 'Please complete the spam check again.')
    }
    if (!env.WITHDRAWALS || !(await env.WITHDRAWALS.head('ledger-ready'))) return unavailable()
    const outcome = await rpc('donate', {
      p_digest: b.digest,
      p_body: body,
      p_name: name || null,
      p_year: year ? +year : null,
      p_ai: b.ai,
      p_permission: true,
    })
    if (outcome === 'conflict')
      return fail(
        409,
        'This receipt already belongs to a different or withdrawn submission. Check its status first.',
      )
    if (outcome === 'created') enqueue('New archive submission')
    return json(outcome === 'created' ? 201 : 200, { duplicate: outcome === 'duplicate' })
  } catch {
    return unavailable()
  }
}
