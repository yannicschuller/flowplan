// The commands of the Flowlet tool and what they print.
import { writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BUNDLE_LIMITS, bundleHash } from "../dist/rules.mjs";
import { check } from "./check.mjs";
import { dev } from "./dev.mjs";
import { init } from "./init.mjs";
import { publish } from "./publish.mjs";
import { zip } from "./zip.mjs";

const HELP = `flowlet - build Flowlets for Flowplan

  flowlet init [folder] [--name <name>]   start a new Flowlet
  flowlet dev [folder] [--port <port>]    try it with sample records (127.0.0.1 only)
  flowlet check [folder]                  check it with the server's rules
  flowlet pack [folder] [--out <file>]    write the ZIP to upload in the settings
  flowlet publish [folder] --server <url> --workspace <id> [--flowlet <id> | --new]
                                          upload it as a new Flowlet or version

publish takes the API token from FLOWPLAN_TOKEN or asks for it, never as an
argument. FLOWPLAN_URL can stand for --server.
`;
const OPTIONS = {
  init: { name: { type: "string" } },
  dev: { port: { type: "string" } },
  check: {},
  pack: { out: { type: "string" } },
  publish: { server: { type: "string" }, workspace: { type: "string" }, flowlet: { type: "string" }, new: { type: "boolean" } },
};

export async function main(args, io = {}) {
  const out = io.out ?? ((line) => process.stdout.write(`${line}\n`));
  const err = io.err ?? ((line) => process.stderr.write(`${line}\n`));
  const [command, ...rest] = args;
  // Before anything could print it.
  if (args.some((a) => /^--?(api-?)?(token|key)\b/i.test(a) || /fp_[\w-]{16,}/.test(a)))
    return err("A token never belongs on the command line: it stays in the shell's history and shows in the process list. Set FLOWPLAN_TOKEN, or let publish ask for it. Revoke the token if you typed a real one."), 2;
  if (!command || command === "help" || command === "--help" || command === "-h") return out(HELP), 0;
  if (!Object.hasOwn(OPTIONS, command)) return err(`Unknown command. Try: flowlet help`), 2;
  let values, positionals;
  try {
    ({ values, positionals } = parseArgs({ args: rest, options: { ...OPTIONS[command], help: { type: "boolean", short: "h" } }, allowPositionals: true }));
  } catch {
    // Not the parser's message: it repeats what was typed.
    return err(`These options do not exist. Try: flowlet help`), 2;
  }
  if (values.help) return out(HELP), 0;
  if (positionals.length > 1) return err("Only one folder. Try: flowlet help"), 2;
  const dir = resolve(positionals[0] ?? ".");
  try {
    if (command === "init") {
      const target = init(dir, values.name);
      out(`Created ${target}\nNext: flowlet dev ${positionals[0] ?? "."}`);
      return 0;
    }
    if (command === "dev") {
      const port = values.port === undefined ? undefined : Number(values.port);
      if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65535)) throw new Error("--port needs a number up to 65535.");
      const { url, server } = await dev(dir, { port });
      out(`${url}  (Ctrl+C ends it)`);
      await (io.running?.(server, url) ?? new Promise((done) => server.once("close", done)));
      return 0;
    }
    if (command === "publish") {
      const r = await publish(dir, values, io);
      for (const w of r.warnings) err(`Hint: ${w}`);
      out(`${r.name} ${r.version} is on ${r.server} (Flowlet ${r.id}).`);
      if (r.existed) out("The server had exactly these files already.");
      else if (!r.created) out("Activate the new version under Settings, Block extensions.");
      out("Someone who may edit a page approves its permissions there once.");
      return 0;
    }
    const { errors, warnings, manifest, files, size } = check(dir);
    for (const e of errors) err(`Error: ${e}`);
    for (const w of warnings) err(`Hint: ${w}`);
    if (errors.length) return 1;
    const bundle = zip(files);
    if (bundle.length > BUNDLE_LIMITS.zipBytes) throw new Error("The bundle is larger than 5 MB.");
    if (command === "pack") {
      const file = resolve(values.out ?? join(dir, `${basename(dir)}-${manifest.version}.zip`));
      if (!/\.zip$/i.test(file)) throw new Error("--out needs a file name ending in .zip.");
      writeFileSync(file, bundle);
      out(file);
    }
    out(`${manifest.name} ${manifest.version}: ${files.size} files, ${(size / 1024).toFixed(1)} KB. Version ${bundleHash(files).slice(0, 12)}`);
    return 0;
  } catch (error) {
    err(error.message);
    return 1;
  }
}
