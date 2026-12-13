import { z } from "zod"
import { AsyncLocalStorage } from "node:async_hooks"
import { parseCookie, serializeCookie, type CookieSerializeOptions } from "cookie-es"

export type AfterWork<Result = unknown> = () => Result | Promise<Result>

const cookieName = z.string()
const isCookieName = (cookie: string | { name: string; path: string }): cookie is string => cookieName.safeParse(cookie).success

export class HttpCookies {
  private readonly values
  private readonly changes = new Map<string, string>()

  constructor(header: string | null) {
    this.values = parseCookie(header ?? "")
  }

  get(name: string) {
    const value = this.values[name]
    return value === undefined ? undefined : { name, value }
  }

  set(name: string, value: string, options: CookieSerializeOptions = {}) {
    const path = options.path ?? "/"
    const serialized = serializeCookie(name, value, { ...options, path })
    this.values[name] = value
    this.changes.set(JSON.stringify([name, path, options.domain]), serialized)
  }

  delete(cookie: string | { name: string; path: string }) {
    const { name, path } = isCookieName(cookie) ? { name: cookie, path: "/" } : cookie
    this.set(name, "", { path, expires: new Date(0), maxAge: 0 })
    delete this.values[name]
  }

  apply(headers: Headers) {
    for (const value of this.changes.values()) headers.append("Set-Cookie", value)
  }
}

type Scope = { headers: Headers; cookies: HttpCookies; pending: AfterWork[] }
// Server code may be evaluated in different worker and SSR chunks in one process.
const holder: typeof globalThis & { flowplanHttpScope?: AsyncLocalStorage<Scope> } = globalThis
const storage = (holder.flowplanHttpScope ??= new AsyncLocalStorage<Scope>())

function current() {
  const scope = storage.getStore()
  if (!scope) throw new Error("HTTP request context is unavailable outside a request")
  return scope
}

export const headers = async () => current().headers
export const cookies = async () => current().cookies

export function after(work: AfterWork) {
  current().pending.push(work)
}

export function createHttpScope(request: Request) {
  const state: Scope = { headers: request.headers, cookies: new HttpCookies(request.headers.get("cookie")), pending: [] }
  return {
    cookies: state.cookies,
    run: <T>(fn: () => T) => storage.run(state, fn),
    hasWork: () => state.pending.length > 0,
    // Capture the current batch before awaiting it. Work scheduled inside a callback
    // runs on the next pass, including when another callback in that batch failed.
    settle: () =>
      storage.run(state, async () => {
        const results: PromiseSettledResult<unknown>[] = []
        while (state.pending.length) {
          results.push(...(await Promise.allSettled(state.pending.splice(0).map((work) => Promise.resolve().then(work)))))
        }
        return results
      }),
  }
}
