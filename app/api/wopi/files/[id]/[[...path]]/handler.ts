// The office server's requests (#1664, WOPI): lib/wopi.ts checks and answers
// every one. They come without a cookie and without an origin; the token in
// the address and the office server's signature stand for both.
//   GET  /api/wopi/files/{id}, /api/wopi/files/{id}/contents
//   POST /api/wopi/files/{id}, /api/wopi/files/{id}/contents
import { wopiRequest } from "@/lib/wopi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; path?: string[] }> };
const answer = async (req: Request, { params }: Context) => {
  const { id, path = [] } = await params;
  return await wopiRequest(req, id, path);
};
export const GET = answer;
export const POST = answer;
