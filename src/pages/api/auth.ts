import type { APIRoute } from 'astro'
import { envOf, headers } from '../../lib/server'
export const prerender = false
const origin = 'https://muisto.ai'
export const GET: APIRoute = async ({ url, locals, cookies }) => {
  const { GH_CLIENT_ID: client_id, GH_CLIENT_SECRET: client_secret } = envOf(locals)
  const stop = () =>
    new Response('Login failed. Close the popup and try again.', { status: 403, headers })
  if (url.origin !== origin || !client_id || !client_secret || url.searchParams.has('error'))
    return stop()
  const code = url.searchParams.get('code'),
    name = '__Host-muisto-state',
    redirect_uri = origin + '/api/auth'
  if (!code) {
    const state = crypto.randomUUID()
    cookies.set(name, state, { path: '/', secure: true, httpOnly: true, sameSite: 'lax', maxAge: 600 })
    const args = new URLSearchParams({ client_id, redirect_uri, scope: 'repo', state })
    return new Response(null, {
      status: 302,
      headers: { ...headers, Location: 'https://github.com/login/oauth/authorize?' + args },
    })
  }
  const state = cookies.get(name)?.value
  cookies.delete(name, { path: '/', secure: true })
  if (!state || state !== url.searchParams.get('state')) return stop()
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id, client_secret, code, redirect_uri }),
  })
  const data: any = await res.json()
  if (!res.ok || !data.access_token) return stop()
  const message = JSON.stringify(
    'authorization:github:success:' + JSON.stringify({ token: data.access_token, provider: 'github' }),
  ).replace(/</g, '\\u003c')
  const script =
    'const target="https://muisto.ai";function receive(e){if(e.origin!==target||e.source!==opener)return;removeEventListener("message",receive);opener.postMessage(' +
    message +
    ',target);setTimeout(()=>close(),400)}addEventListener("message",receive);opener?.postMessage("authorizing:github",target)'
  return new Response(
    '<!doctype html><title>Login</title>Completing sign-in…<script>' + script + '</script>',
    { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } },
  )
}
