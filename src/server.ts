import handler, { createServerEntry } from "@tanstack/react-start/server-entry"
import { bootstrapNode } from "../instrumentation"
import { handleHttp } from "../app/http-entry"
import { serveResource } from "./server/resources"

export { bootstrapNode }

export default createServerEntry({
  async fetch(request, options) {
    await bootstrapNode()
    return handleHttp(request, async (req) => {
      const resource = await serveResource(req)
      if (resource) return resource
      return handler.fetch(req, options)
    })
  },
})
