// A small office server for the tests (#1664): the discovery of Collabora
// Online or OnlyOffice with keys made at runtime, an "editor" page that
// takes the token from the form, and the WOPI requests the real ones send,
// signed the way they sign. Neither of them runs here.
import { createServer, type Server } from "node:http";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { AddressInfo } from "node:net";
import { proofBytes, ticksOf } from "../../modules/office/office-proof";

export type ProofPair = { privateKey: KeyObject; modulus: string; exponent: string };
export function newProofPair(): ProofPair {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const base64 = (value = "") => Buffer.from(value, "base64url").toString("base64");
  return { privateKey, modulus: base64(jwk.n), exponent: base64(jwk.e) };
}
export type FakeOptions = {
  product?: "collabora" | "onlyoffice";
  // null: the server signs nothing.
  keys?: { current: ProofPair; old?: ProofPair } | null;
  // What the editor page does (its script), for the browser spec.
  editor?: string;
};

const EDIT = ["docx", "xlsx", "pptx", "odt", "ods", "odp"];
const VIEW = ["doc", "xls", "ppt"];
export function discoveryXml(base: string, { product = "collabora", keys }: FakeOptions) {
  const action = (name: string, ext: string) =>
    product === "collabora"
      ? `<action default="true" ext="${ext}" name="${name}" urlsrc="${base}/browser/abc123/cool.html?"/>`
      : `<action name="${name}" ext="${ext}" default="true" requires="locks,update" urlsrc="${base}/hosting/wopi/${ext.startsWith("x") ? "cell" : "word"}/${name}?&lt;rs=DC_LLCC&amp;&gt;&lt;dchat=DISABLE_CHAT&amp;&gt;&lt;thm=THEME_ID&amp;&gt;&lt;ui=UI_LLCC&amp;&gt;&lt;wopisrc=WOPI_SOURCE&amp;&gt;&amp;"/>`;
  const proof = keys
    ? `<proof-key value="unused" modulus="${keys.current.modulus}" exponent="${keys.current.exponent}" oldvalue="unused" oldmodulus="${(keys.old ?? keys.current).modulus}" oldexponent="${(keys.old ?? keys.current).exponent}"/>`
    : "";
  return `<?xml version="1.0" encoding="utf-8"?><wopi-discovery><net-zone name="external-http"><app name="writer">${EDIT.flatMap((e) => [action("view", e), action("edit", e)]).join("")}${VIEW.map((e) => action("view", e)).join("")}<action name="edit" ext="exe" urlsrc="${base}/x?"/></app></net-zone>${proof}</wopi-discovery>`;
}

export type FakeOfficeServer = { url: string; options: FakeOptions; asked: string[]; close(): Promise<void> };
export async function fakeOfficeServer(options: FakeOptions = {}, port = 0): Promise<FakeOfficeServer> {
  const asked: string[] = [];
  const server: Server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const base = `http://${req.headers.host}`;
    if (req.url === "/hosting/discovery") {
      res.writeHead(200, { "Content-Type": "text/xml" });
      return void res.end(discoveryXml(base, options));
    }
    if (req.method === "POST" && /^\/(browser|hosting\/wopi)\//.test(req.url || "")) {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", () => {
        const form = Object.fromEntries(new URLSearchParams(body));
        const source = /[?&]wopisrc=([^&]+)/i.exec(req.url || "")?.[1] ?? "";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        const given = JSON.stringify({ form, source: decodeURIComponent(source), url: req.url }).replace(/</g, "\\u003c");
        res.end(`<!doctype html><meta charset="utf-8"><title>Fake editor</title><body><script>window.given=${given}</script><script>${options.editor ?? ""}</script></body>`);
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    options,
    asked,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(() => done()))),
  };
}

// The headers an office server signs a request with.
export function proofHeaders(url: string, token: string, keys: { current: ProofPair; old?: ProofPair }, at = Date.now()) {
  const ticks = ticksOf(at);
  const data = proofBytes(token, url, ticks);
  const by = (pair: ProofPair) => sign("RSA-SHA256", data, pair.privateKey).toString("base64");
  return { "X-WOPI-TimeStamp": String(ticks), "X-WOPI-Proof": by(keys.current), "X-WOPI-ProofOld": by(keys.old ?? keys.current) };
}
