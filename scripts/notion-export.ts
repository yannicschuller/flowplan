// Export a Flowplan workspace archive into Notion (modules/import-export/exporters/notion-export.ts).
//
//   NOTION_TOKEN=ntn_… node --import tsx scripts/notion-export.ts <archive.zip> <notion page id or URL> [--space <name or id>]…
//
// The archive is Settings → Import & export → Export → Workspace as ZIP.
// The Notion page must be shared with the integration (… → Connections).
// Everything is created below it in a new page; the report (what was left
// out or simplified, Flowplan id → Notion id) is written next to the archive.
import { errorText } from "../modules/platform/error-message";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

// The archive code opens no database of its own here.
process.env.FLOWPLAN_DATA_DIR ||= mkdtempSync(join(tmpdir(), "flowplan-notion-export-"));
const { readZip, archiveSchema } = await import("../modules/import-export/archive");
const { exportToNotion } = await import("../modules/import-export/exporters/notion-export");
const { checkNotionToken } = await import("../modules/import-export/importers/notion-api");

function usage(message: string): never {
  process.stderr.write(`${message}\nUsage: NOTION_TOKEN=ntn_… node --import tsx scripts/notion-export.ts <archive.zip> <notion page id or URL> [--space <name or id>]…\n`);
  process.exit(2);
}

const args = process.argv.slice(2);
const spaceArgs: string[] = [];
const positional: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--space") spaceArgs.push(args[++i] || usage("--space needs a value"));
  else positional.push(args[i]);
}
const [archivePath, pageArg] = positional;
if (!archivePath || !pageArg) usage("Missing arguments.");
const pageId = /([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i.exec(pageArg)?.[1];
if (!pageId) usage("The Notion page is neither an id nor a page URL.");
let token: string;
try {
  token = checkNotionToken(process.env.NOTION_TOKEN);
} catch (error) {
  usage(`NOTION_TOKEN: ${errorText(error)}`);
}

const zip = await readZip(readFileSync(archivePath));
const manifest = zip.get("flowplan.json");
if (!manifest) usage("This is not a Flowplan workspace archive (no flowplan.json).");
const archive = archiveSchema.parse(JSON.parse(manifest.toString("utf8")));
const spaces = spaceArgs.map((wanted) => {
  const space = archive.spaces.find((s) => s.id === wanted || s.name.toLowerCase() === wanted.toLowerCase());
  return space?.id ?? usage(`No space "${wanted}" in the archive (${archive.spaces.map((s) => s.name).join(", ")}).`);
});

let lastLine = "";
const result = await exportToNotion(token, pageId, archive, {
  spaces,
  fileData: (fileId) => zip.get(`files/${fileId}`),
  progress: (step, done, total) => {
    const line = `${step}: ${done}/${total}`;
    if (line !== lastLine) process.stderr.write(`\r${(lastLine = line).padEnd(40)}`);
  },
});
process.stderr.write("\n");

const reportPath = join(dirname(archivePath), `${basename(archivePath, ".zip")}.notion-export.json`);
writeFileSync(reportPath, JSON.stringify(result, null, 2));
const byKind = result.notes.reduce<Record<string, number>>((acc, n) => ({ ...acc, [n.kind]: (acc[n.kind] || 0) + 1 }), {});
process.stdout.write(
  [
    `Notion page: https://www.notion.so/${result.root.replaceAll("-", "")}`,
    `Pages ${result.pages}, databases ${result.databases}, records ${result.records}, files ${result.files} (${result.requests} requests)`,
    `Notes: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`,
    `Report: ${reportPath}`,
  ].join("\n") + "\n",
);
