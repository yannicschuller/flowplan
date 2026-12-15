// The Typst preview of code blocks (#92, modules/documents/typst-render.ts) in the
// browser: the compiler and renderer as WebAssembly and the default fonts,
// served from their packages – loaded only when a Typst block is previewed,
// never from a CDN.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TYPST_FONTS } from "@/modules/documents/typst-assets";

export const runtime = "nodejs";
const FILES = new Map<string, string[]>([
  ["compiler.wasm", ["@myriaddreamin", "typst-ts-web-compiler", "pkg", "typst_ts_web_compiler_bg.wasm"]],
  ["renderer.wasm", ["@myriaddreamin", "typst-ts-renderer", "pkg", "typst_ts_renderer_bg.wasm"]],
  ...TYPST_FONTS.map((name): [string, string[]] => [name, ["@typst-wasm", "fonts", "dist", "files", name]]),
]);
const TYPES = { wasm: "application/wasm", otf: "font/otf", ttf: "font/ttf" };
const hasType = (ext: string): ext is keyof typeof TYPES => Object.hasOwn(TYPES, ext);

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const path = FILES.get(file) ?? null;
  const ext = file.split(".").pop() || "";
  if (!path) return new Response("Not found", { status: 404 });
  try {
    const body = await readFile(join(process.cwd(), "node_modules", ...path));
    return new Response(body, {
      headers: {
        "Content-Type": hasType(ext) ? TYPES[ext] : "application/octet-stream",
        "Cache-Control": "public, max-age=604800",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
