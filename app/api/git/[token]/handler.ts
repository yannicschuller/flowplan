import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { transaction } from "@/modules/platform/db";
import { receiveGitWebhook } from "@/modules/issues/git-integration";

// Webhooks from GitHub, GitLab and Gitea/Forgejo (no session: the token in
// the address finds the database, the signature proves the sender).
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    // Not during an instance move (modules/instance/instance-read-only.ts): the sender retries.
    await refuseWhileReadOnly(req);
    const { token } = await params;
    const body = await readTextLimited(req, 5_000_000);
    return Response.json(await transaction(async () => await receiveGitWebhook(token, req.headers, body)));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Webhook konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
