export async function send(route: string, body: object) {
  const response = await fetch('/api/' + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }).catch(() => {
    // The browser's own text ("Failed to fetch", "Load failed") is not useful to a visitor.
    throw Error('Connection failed. Check your network and try again.')
  })
  const data = await response.json().catch(() => null)
  if (typeof data?.ok !== 'boolean') {
    throw Error(
      route === 'admin'
        ? 'Studio access could not be verified. Refresh and sign in again.'
        : 'The site could not confirm your request. Please try again later.',
    )
  }
  if (!response.ok || !data.ok) throw Error(data.error || 'Please try again.')
  return data
}
document.querySelectorAll<HTMLFormElement>('form[data-route]').forEach((form) => {
  form.onsubmit = async (e) => {
    e.preventDefault()
    const out = form.querySelector('output')!,
      btn = form.querySelector('button')!
    btn.disabled = true
    try {
      await send(form.dataset.route!, Object.fromEntries(new FormData(form)))
      form.reset()
      out.textContent =
        form.dataset.route === 'contact'
          ? 'Message received. Thank you.'
          : 'Report received for review.'
    } catch (err) {
      out.textContent = (err as Error).message
    } finally {
      btn.disabled = false
    }
  }
})
