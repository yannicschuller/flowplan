// Build a separate app for Playwright. The release guard is also enforced by Vite.
import {spawnSync} from "node:child_process"
import {cpSync,existsSync,rmSync} from "node:fs"
import {join} from "node:path"

const root=process.cwd()
export const distDir="dist-e2e"
if(process.env.FLOWPLAN_CHANNEL)throw new Error("A release cannot use the browser build")
const result=spawnSync("pnpm",["run","build"],{
 stdio:"inherit",
 env:{...process.env,FLOWPLAN_E2E_BUILD:"1",FLOWPLAN_START_DIST:distDir,
 NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES:process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES??"de"}
})
if(result.status!==0)process.exit(result.status??1)
const standalone=join(root,distDir)
// The draw.io Flowplan ships (#454), where the image has it – if this
// checkout fetched it (node scripts/drawio-fetch.mjs). Without it the
// build's draw.io is the public embed.diagrams.net, and the spec of the
// shipped copy (tests/browser/drawio-offline.spec.ts) is skipped.
const drawio = join(standalone, "vendor", "drawio");
rmSync(drawio, { recursive: true, force: true });
if (existsSync(join(root, "vendor", "drawio", ".flowplan-drawio.json"))) cpSync(join(root, "vendor", "drawio"), drawio, { recursive: true });
else console.log("No draw.io in vendor/drawio (node scripts/drawio-fetch.mjs): the build uses embed.diagrams.net.");
console.log(`Browser specs' build in ${distDir}.`);
