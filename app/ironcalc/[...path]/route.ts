// The calculation engine of the spreadsheet editor (components/office/
// sheet/file.ts): IronCalc compiled to WebAssembly (@ironcalc/wasm, MIT or
// Apache-2.0), served unchanged from the package and from Flowplan's own
// origin, only when a spreadsheet is opened. The browser asks each time
// whether it is still the same one: the engine and the script that loads it
// have to be of one version. The Content Security Policy needs nothing new:
// 'wasm-unsafe-eval' is already allowed.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
let tag: string | undefined;

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if ((path || []).join("/") !== "wasm_bg.wasm") return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "public, no-cache", "X-Content-Type-Options": "nosniff" };
  if (tag && request.headers.get("if-none-match")?.replace(/^W\//, "") === tag) return new Response(null, { status: 304, headers: { ...headers, ETag: tag } });
  try {
    const body = await readFile(join(process.cwd(), "node_modules", "@ironcalc", "wasm", "wasm_bg.wasm"));
    tag ??= `"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`;
    return new Response(body, { headers: { ...headers, "Content-Type": "application/wasm", ETag: tag } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
