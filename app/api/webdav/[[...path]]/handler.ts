// Folders as a network drive (#1663): lib/webdav.ts checks and answers every
// request. PROPFIND, LOCK and the other methods Next.js does not know come as
// POST (lib/webdav-install.ts); a POST of its own is none of WebDAV's.
import { handleWebdav } from "@/lib/webdav";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (req: Request) => handleWebdav(req);
export const GET = answer;
export const HEAD = answer;
export const OPTIONS = answer;
export const POST = answer;
export const PUT = answer;
export const DELETE = answer;
