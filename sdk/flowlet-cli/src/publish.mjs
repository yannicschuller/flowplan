// flowlet publish: uploads the bundle to a Flowplan server (POST
// /api/flowlets) with a personal API token.
//
// The token comes from FLOWPLAN_TOKEN or a hidden prompt: an argument would
// stay in the shell's history and show in the process list. It is sent only
// to the server named on the command line or in FLOWPLAN_URL – never to one
// a file in the folder names –, over HTTPS (or to this computer), without
// following redirects, and it is cut out of everything printed.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUNDLE_LIMITS } from "../dist/rules.mjs";
import { check } from "./check.mjs";
import { zip } from "./zip.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Which Flowlet the folder is on which server: { "<server>": { workspace, flowlet } }.
export const LINK_FILE = ".flowlet.json";

export function serverUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("The server's address is not valid. Example: https://flowplan.example.com");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("The server needs an https:// address (http:// only for this computer).");
  if (url.username || url.password) throw new Error("The server's address may not hold a user name or password.");
  return url.origin;
}
export const redact = (text, token) => (token ? String(text).split(token).join("[token]") : String(text));

function links(dir) {
  try {
    const value = JSON.parse(readFileSync(join(dir, LINK_FILE), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
// Reads a line without showing it.
export function promptHidden(question, input = process.stdin, output = process.stderr) {
  if (!input.isTTY) throw new Error("No token. Set FLOWPLAN_TOKEN, or run this in a terminal to be asked for it.");
  return new Promise((resolve, reject) => {
    output.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    let value = "";
    const end = (error) => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      output.write("\n");
      if (error) reject(error);
      else resolve(value.trim());
    };
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\r" || c === "\n") return end();
        if (c === "\u0003" || c === "\u0004") return end(new Error("Cancelled."));
        if (c === "\u007f" || c === "\b") value = value.slice(0, -1);
        else if (c >= " ") value += c;
      }
    };
    input.on("data", onData);
  });
}

export async function publish(dir, options, { env = process.env, ask = promptHidden, fetch = globalThis.fetch } = {}) {
  const raw = options.server || env.FLOWPLAN_URL;
  const stored = links(dir);
  if (!raw) {
    const known = Object.keys(stored);
    throw new Error(`Name the server: --server https://flowplan.example.com (or FLOWPLAN_URL).${known.length ? ` Published before to: ${known.join(", ")}` : ""}`);
  }
  const server = serverUrl(raw);
  const link = Object.hasOwn(stored, server) && stored[server] ? stored[server] : {};
  const workspace = options.workspace || link.workspace;
  if (!UUID.test(workspace || "")) throw new Error("Name the workspace: --workspace <ID> (the ID in the address of the workspace's settings, or from GET /api/bootstrap).");
  // Another workspace than last time: a new Flowlet there.
  const flowlet = options.new ? undefined : options.flowlet || (link.workspace === workspace ? link.flowlet : undefined);
  if (flowlet !== undefined && !UUID.test(flowlet)) throw new Error("--flowlet needs the Flowlet's ID.");
  const { errors, warnings, files, manifest } = check(dir);
  if (errors.length) throw new Error(["The Flowlet has problems:", ...errors.map((e) => `  ${e}`)].join("\n"));
  const bundle = zip(files);
  if (bundle.length > BUNDLE_LIMITS.zipBytes) throw new Error("The bundle is larger than 5 MB.");
  const token = (env.FLOWPLAN_TOKEN || (await ask(`API token for ${server}: `)) || "").trim();
  if (!token) throw new Error("No token.");
  // eslint-disable-next-line no-control-regex
  if (/[^\x21-\x7e]/.test(token)) throw new Error("The token holds characters a token never has.");
  const form = new FormData();
  form.set("workspaceId", workspace);
  if (flowlet) form.set("flowletId", flowlet);
  form.set("file", new Blob([bundle], { type: "application/zip" }), "flowlet.zip");
  let response, body;
  try {
    response = await fetch(`${server}/api/flowlets`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form, redirect: "error" });
    body = await response.json().catch(() => ({}));
  } catch (error) {
    throw new Error(redact(`${server} could not be reached: ${error.cause?.message || error.message}`, token));
  }
  if (!response.ok) throw new Error(redact(`The server refused (${response.status}): ${typeof body.error === "string" ? body.error.slice(0, 300) : "no reason given"}`, token));
  if (!UUID.test(body.id || "")) throw new Error("The server's answer is not one of Flowplan's.");
  writeFileSync(join(dir, LINK_FILE), JSON.stringify({ ...stored, [server]: { workspace, flowlet: body.id } }, null, 2) + "\n");
  return { server, workspace, id: body.id, created: !!body.created, existed: !!body.existed, version: manifest.version, name: manifest.name, warnings };
}
