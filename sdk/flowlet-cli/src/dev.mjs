// flowlet dev: the folder in a frame as in Flowplan – the same policy, the
// same sandbox, the same SDK – on a page that stands in for Flowplan, with
// sample records (dist/host.js).
//
// Only this computer, and only this page:
// - bound to 127.0.0.1; there is no option for another address.
// - The Host header must name this server: a foreign website whose domain
//   suddenly points to 127.0.0.1 (DNS rebinding) gets nothing.
// - Requests of other origins are refused. The frame itself has no origin
//   ("null"), as any sandboxed frame has: its files lie below an address
//   with a random part that changes with every start.
// - Only files that belong into the bundle, by their bundle path: no "..",
//   no hidden files, no links, nothing outside the folder.
// - Reading only (GET, HEAD); nothing here holds a token or reaches Flowplan.
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_LIMITS, BUNDLE_PATH, FLOWLET_SDK_CSS, FLOWLET_SDK_JS, FLOWLET_SDK_VERSION, bundleType, flowletPolicy, isNetworkGrant, networkOrigin } from "../dist/rules.mjs";
import { check } from "./check.mjs";
import { belongs, listFiles } from "./files.mjs";

const asset = (name) => readFileSync(fileURLToPath(new URL(`../dist/${name}`, import.meta.url)));
const PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>flowlet dev</title><link rel="stylesheet" href="/host.css"></head>
<body><div id="host"></div><script src="/host.js"></script></body>
</html>
`;
const PAGE_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// The bytes of one file of the bundle, or null.
export function bundleFile(root, path) {
  if (!BUNDLE_PATH.test(path) || !bundleType(path) || !path.split("/").every(belongs)) return null;
  const full = join(root, ...path.split("/"));
  const stat = lstatSync(full, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > BUNDLE_LIMITS.fileBytes) return null;
  // A folder on the way could be a link out of here.
  if (realpathSync(full) !== full || !full.startsWith(root + sep)) return null;
  return readFileSync(full);
}

export async function dev(dir, { port = 4870 } = {}) {
  const root = realpathSync(resolve(dir));
  listFiles(root);
  const secret = randomBytes(24).toString("hex");
  // As in Flowplan: /ext/<Flowlet>/<version>/<file>.
  const id = secret.slice(0, 24);
  const version = secret.slice(24);
  const base = `/ext/${id}/${version}/`;
  let own = new Set();
  const server = createServer((req, res) => {
    const send = (status, type, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'", ...headers });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const refuse = (status, text) => send(status, "text/plain; charset=utf-8", text);
    try {
      if (!own.has(req.headers.host)) return refuse(403, "Forbidden");
      if (req.method !== "GET" && req.method !== "HEAD") return refuse(405, "Method not allowed");
      const { host, origin } = req.headers;
      const site = req.headers["sec-fetch-site"];
      const path = req.url.split("?")[0];
      const framed = path.startsWith("/ext/");
      if (origin !== undefined && origin !== `http://${host}` && !(framed && origin === "null")) return refuse(403, "Forbidden");
      // Another page on this computer (another port) is "same-site", a website "cross-site".
      if (!framed && site !== undefined && site !== "same-origin" && site !== "none") return refuse(403, "Forbidden");
      if (path === "/") return send(200, "text/html; charset=utf-8", PAGE, { "Content-Security-Policy": PAGE_POLICY, "X-Frame-Options": "DENY" });
      if (path === "/host.js") return send(200, "text/javascript; charset=utf-8", asset("host.js"), { "Cross-Origin-Resource-Policy": "same-origin" });
      if (path === "/host.css") return send(200, "text/css; charset=utf-8", asset("host.css"), { "Cross-Origin-Resource-Policy": "same-origin" });
      if (path === "/state.json") return send(200, "application/json; charset=utf-8", JSON.stringify(state(root, base)), { "Cross-Origin-Resource-Policy": "same-origin" });
      if (!framed) return refuse(404, "Not found");
      const cors = origin === "null" ? { "Access-Control-Allow-Origin": "null" } : {};
      const sdk = `/ext/sdk/${FLOWLET_SDK_VERSION}/flowlet.`;
      if (path === `${sdk}js`) return send(200, "text/javascript; charset=utf-8", FLOWLET_SDK_JS, cors);
      if (path === `${sdk}css`) return send(200, "text/css; charset=utf-8", FLOWLET_SDK_CSS, cors);
      if (!path.startsWith(base)) return refuse(404, "Not found");
      const file = decodeURIComponent(path.slice(base.length));
      const bytes = bundleFile(root, file);
      if (!bytes) return refuse(404, "Not found");
      return send(200, bundleType(file), bytes, { ...cors, "Content-Security-Policy": flowletPolicy(`http://${host}`, id, version, network(root)) });
    } catch {
      return refuse(400, "Bad request");
    }
  });
  await new Promise((done, failed) => {
    server.once("error", failed);
    server.listen(port, "127.0.0.1", done);
  });
  const bound = server.address().port;
  own = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
  return { server, url: `http://127.0.0.1:${bound}/`, base };
}

// The addresses the manifest asks for: reachable here, in Flowplan only when
// the administrators allow them.
const network = (root) => check(root).manifest?.grants.filter(isNetworkGrant).map(networkOrigin) ?? [];
// The page asks every second: changed files load the frame again.
let last = { key: "", value: null };
function state(root, base) {
  const key = `${base} ${listFiles(root).paths.map((f) => `${f.path}:${f.size}:${f.time}`).join("|")}`;
  if (last.key !== key) {
    const { errors, warnings, manifest } = check(root);
    last = { key, value: { stamp: randomBytes(6).toString("hex"), base, errors, warnings, manifest } };
  }
  return last.value;
}
