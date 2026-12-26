import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { after, NextResponse } from "next/server";
import { HttpError, refuseWhileReadOnly } from "@/lib/auth";
import { receiveIssueWebhook, syncIssues } from "@/lib/issue-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Issue and comment webhooks from GitHub, GitLab or Forgejo/Gitea (no session: the token in
// the address finds the connection, the signature or secret proves the
// sender). The pull runs after the answer, so the provider is not kept
// waiting.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    // Not during an instance move (lib/instance-read-only.ts): the sender retries.
    await refuseWhileReadOnly(req);
    const { token } = await params;
    const body = await readTextLimited(req, 5_000_000);
    const result = await receiveIssueWebhook(token, req.headers, body);
    if (result.pages.length)
      after(async () => {
        for (const page of result.pages)
          try {
            // A run for another repository of the same database may be on: wait for it.
            for (let tries = 0; tries < 10 && (await syncIssues(page, { repos: result.repos })).running; tries++) await new Promise((done) => setTimeout(done, 3000));
          } catch (error) {
            console.error("Issue sync failed", error);
          }
      });
    return NextResponse.json({ ok: true, databases: result.pages.length }, { status: 202 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Webhook konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
