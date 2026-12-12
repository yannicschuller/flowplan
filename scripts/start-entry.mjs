// Copied to <artifact>/server.js. Set the working directory before any
// runtime modules resolve their schema, OCR data, workers or release notes.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createStartServer, drainServer } from "./start-server.mjs"

process.env.FLOWPLAN_DATA_DIR = resolve(process.env.FLOWPLAN_DATA_DIR || "data")
process.chdir(import.meta.dirname)
process.env.FLOWPLAN_START_DIST = import.meta.dirname
process.env.NODE_ENV = "production"
const { default: entry, bootstrapNode } = await import("./server/server.js")
const { assets, gzip } = JSON.parse(readFileSync("start-build.json", "utf8"))
const server = createStartServer(entry, resolve("client"), assets, gzip)
await bootstrapNode({ drainServer: (deadline) => drainServer(server, deadline) })
const timeout = (process.env.FLOWPLAN_REQUEST_TIMEOUT || "").trim()
server.requestTimeout = /^\d{1,7}$/.test(timeout) ? Number(timeout) * 1000 : 21600000
if (server.requestTimeout) server.headersTimeout = Math.min(server.headersTimeout, server.requestTimeout)
const host = process.env.HOSTNAME || "0.0.0.0"
const port = Number(process.env.PORT || 3000)
server.listen(port, host, () => console.log("Flowplan listening on", server.address()))
