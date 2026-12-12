import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { transaction } from "@/modules/platform/db";
import { receiveSlackEvent } from "@/modules/api/slack-replies";

// Slack Event Subscriptions of a Slack webhook (no session: the signing
// secret proves the sender); thread replies become record comments.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Not during an instance move (modules/instance/instance-read-only.ts): the sender retries.
    await refuseWhileReadOnly(req);
    const { id } = await params;
    const body = await readTextLimited(req, 1_000_000);
    return Response.json(await transaction(async () => await receiveSlackEvent(id, req.headers, body)));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Webhook konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : e instanceof SyntaxError ? 400 : serverError(e) },
    );
  }
}
