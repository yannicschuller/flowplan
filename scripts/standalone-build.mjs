import { cpSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"

export const standaloneDir = resolve(process.env.FLOWPLAN_START_DIST || "dist")
if (!existsSync(join(standaloneDir, "server.js"))) throw new Error("Run pnpm run build before checking the standalone build.")

export function copyStandalone(app) {
  // Preserve relative symlinks as Docker does. Resolving them into the
  // checkout would mask missing files by using its node_modules (#1054).
  cpSync(standaloneDir, app, { recursive: true, verbatimSymlinks: true })
}
