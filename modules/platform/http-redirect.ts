// OAuth callbacks use a temporary redirect and forms can override it with 303.
// Keep headers mutable so the host can add cookies and the response policy.
export function httpRedirect(target: URL | string, init: ResponseInit = {}) {
  const headers = new Headers(init.headers)
  headers.set("Location", new URL(target).href)
  return new Response(null, { status: 307, ...init, headers })
}
