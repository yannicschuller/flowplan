// Folders as a network drive (#1663): modules/webdav/webdav.ts checks and answers every
// request. PROPFIND, LOCK and the other methods of WebDAV come as
// POST (modules/webdav/webdav-install.ts); a POST of its own is none of WebDAV's.
import { handleWebdav } from "@/modules/webdav/webdav";

const answer = (req: Request) => handleWebdav(req);
export const GET = answer;
export const HEAD = answer;
export const OPTIONS = answer;
export const POST = answer;
export const PUT = answer;
export const DELETE = answer;
