// Copied to <artifact>/server.js. Set the working directory before any
// runtime modules resolve their schema, OCR data, workers or release notes.
import { AsyncLocalStorage } from "node:async_hooks"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createStartServer, drainServer, warmUpAfterListen } from "./start-server.mjs"

// pnpm start runs in the project root. A standalone archive owns its data
// regardless of the directory from which server.js or processes.mjs runs.
const dataRoot = process.argv[2] === "--project-data" ? process.cwd() : import.meta.dirname
process.env.FLOWPLAN_DATA_DIR = resolve(dataRoot, process.env.FLOWPLAN_DATA_DIR || "data")
process.chdir(import.meta.dirname)
process.env.FLOWPLAN_START_DIST = import.meta.dirname
process.env.NODE_ENV = "production"
const { default: entry, bootstrapNode } = await import("./server/server.js")
const { assets, gzip } = JSON.parse(readFileSync("start-build.json", "utf8"))
// Only detached work originating in a request can fail independently.
// Keep bootstrap and process-level failures fatal for the supervisor.
const inRequest = new AsyncLocalStorage()
const handler = { fetch: (request) => inRequest.run(true, () => entry.fetch(request)) }
const server = createStartServer(handler, resolve("client"), assets, gzip)
await bootstrapNode({ drainServer: (deadline) => drainServer(server, deadline) })
process.on("unhandledRejection", (error) => {
  if (!inRequest.getStore()) throw error
  console.error("Unhandled rejection in background request work", error)
})
const timeout = (process.env.FLOWPLAN_REQUEST_TIMEOUT || "").trim()
server.requestTimeout = /^\d{1,7}$/.test(timeout) ? Number(timeout) * 1000 : 21600000
if (server.requestTimeout) server.headersTimeout = Math.min(server.headersTimeout, server.requestTimeout)
const host = process.env.HOSTNAME || "0.0.0.0"
const port = Number(process.env.PORT || 3000)
warmUpAfterListen(server, handler)
server.listen(port, host, () => console.log("Flowplan listening on", server.address()))
