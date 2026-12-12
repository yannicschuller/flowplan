import { routeHttp } from "../../proxy"

// Record exactly what the renderer receives after host checks and rewrites.
export async function proxy(request: Request) {
  let forwarded: Headers | undefined
  let rewrite: URL | undefined
  const response = await routeHttp(request, (options) => {
    forwarded = options.headers
    rewrite = options.rewrite
    return new Response(null)
  })
  return Object.assign(response, { forwarded, rewrite })
}
