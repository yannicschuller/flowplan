// AI: running prompts for features, the person's AI settings, and the
// administration's connection tests and model downloads (lib/ai). Every
// route needs a browser session; demo accounts are refused, changes also
// need the origin check. Keys never appear in an answer. API tokens reach
// only the features that answer with text (run, ask, write, summarize) and
// only with the permission "KI und Transkription" (#199,
// lib/ai/token-access.ts); settings and everything that changes content
// stay with the browser.
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { readTextLimited } from "@/lib/request-body";
import { limitAiLookup, limitAiSetup } from "@/lib/action-limits";
import { requireAdmin, requireMember, requirePage } from "@/lib/permissions";
import type { Identity } from "@/lib/types";
import { AI_FEATURE_IDS, AI_REASON_TEXT, AI_RUN_FEATURE_IDS } from "@/lib/ai/features";
import { aiBlockInfo, aiPageAccess, aiRules } from "@/lib/ai/access";
import { aiProviderSource, aiStatus, draftProviderConfig, instanceProviderConfig, userProviderConfig } from "@/lib/ai/resolve";
import { adminQuotas, quotaStatus } from "@/lib/ai/quota";
import { aiRuleView } from "@/lib/ai/admin-rule";
import { QUOTA_PERIODS } from "@/lib/ai/quota-shared";
import { aiStreamResponse, AI_LIMITS } from "@/lib/ai/run";
import { listModels, pullModel, testConnection } from "@/lib/ai/providers";
import { adminAiView, assertSettingsCaller, instanceAiSettings, userAiSettings, userKeyInfo } from "@/lib/ai/settings";
import { savedProvidersView } from "@/lib/ai/saved-providers";
import { modelRuleKinds } from "@/lib/ai/model-policy";
import { redactSecrets } from "@/lib/ai/redact";
import { requireTokenAi } from "@/lib/ai/token-access";
import { askInput, prepareAsk, NOTHING_FOUND } from "@/lib/ai/ask";
import { suggestPageEdits } from "@/lib/ai/page-edit";
import { resolveLinkTitles } from "@/lib/ai/link-candidates";
import { TITLE_LINK_LIMITS } from "@/lib/ai/title-links";
import { semanticStats } from "@/lib/ai/semantic";
import { aiDatabaseStatus, proposeDatabase, queueAiCells, runAiCell } from "@/lib/ai/database";
import { ct } from "@/lib/content-locale";
import { aiWriteResponse, WRITE_LIMITS } from "@/lib/ai/write";
import { aiSummaryResponse, SUMMARY_LIMITS } from "@/lib/ai/summarize";
import { aiJournalSummaryResponse } from "@/lib/ai/journal-summary";
import { ACTION_LIMITS, proposeActions, runActions, type ProposeInput } from "@/lib/ai/actions";
import { RESULT_LIMITS, proposeResults, runResults } from "@/lib/ai/results";
import { runPlan, undoPlan } from "@/lib/ai/plan";
import { planResponse } from "@/lib/ai/plan-read";
import { FLASHCARD_LIMITS, addFlashcards, proposeFlashcards, type ProposeCardsInput } from "@/lib/ai/flashcards";
import { checkDeviceSuggestion, suggestCapture, SUGGEST_LIMITS } from "@/lib/ai/capture-suggest";
import { suggestInboxSort } from "@/lib/ai/inbox-sort";
import { improveCapture, IMPROVE_LIMITS } from "@/lib/ai/capture-improve";
import { suggestTitles } from "@/lib/ai/titles";
import { suggestFeatures } from "@/lib/ai/feature-suggest";
import { clusterNotes, generateStructure, splitNotes, summarizeBoard } from "@/lib/ai/whiteboard";
import { aiDraftWorkflow } from "@/lib/workflows/ai-builder";
import { proposeDashboard } from "@/lib/ai/dashboard-builder";
import { aiFlowlet } from "@/lib/ai/flowlet-builder";
import { HANDWRITING_BODY_LIMIT, recognizeHandwriting } from "@/lib/ai/handwriting";
import { askPicture, PICTURE_BODY_LIMIT } from "@/lib/ai/picture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function error(e: unknown) {
  if (e instanceof z.ZodError)
    return NextResponse.json({ error: "Ungültige Eingabe.", details: e.issues.map((i) => i.message) }, { status: 400 });
  if (!(e instanceof HttpError)) console.error("KI:", redactSecrets(String((e as Error)?.message || e)));
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? (e.status === 499 ? 400 : e.status) : serverError(e) },
  );
}
const noStore = { headers: { "Cache-Control": "no-store" } };

async function signedIn() {
  const user = await requireUser();
  assertSettingsCaller(user);
  return user;
}
// Feature endpoints that only answer with text: API tokens with "KI und
// Transkription" as well (the AI gate in lib/ai/resolve.ts checks again).
const TOKEN_AI_PATHS = new Set(["run", "ask", "write", "summarize"]);
async function caller(path: string[]) {
  const user = await requireUser();
  if (!user.apiScope || path.length !== 1 || !TOKEN_AI_PATHS.has(path[0])) {
    assertSettingsCaller(user);
    return user;
  }
  await requireTokenAi(user);
  return user;
}
// A small JSON body, read with a limit.
async function body(req: Request, limit: number) {
  // Counted while streaming: a body without Content-Length stops at the limit too.
  const text = await readTextLimited(req, limit);
  try {
    return JSON.parse(text || "{}") as unknown;
  } catch {
    throw new HttpError(400, "Ungültige Eingabe.");
  }
}
function built(result: Awaited<ReturnType<typeof instanceProviderConfig>>) {
  if (!result.ok) throw new HttpError(409, AI_REASON_TEXT[result.reason][0]);
  return result.config;
}

// The provider whose models are listed: the one typed in the form when the
// body names one, else the saved one.
async function modelsConfig(req: Request, user: Identity, scope: "instance" | "user") {
  const b = await body(req, 10_000);
  if (b && typeof b === "object" && "provider" in b) return await draftProviderConfig(user, scope, b);
  return built(scope === "instance" ? await instanceProviderConfig() : await userProviderConfig(user));
}

// What the settings page shows: the person's choices, their own provider
// without its key (only "stored · …abcd"), their rules and the status.
async function settingsView(user: Identity, workspaceId: string | null) {
  const instance = await instanceAiSettings();
  return {
    settings: await userAiSettings(user.id),
    key: await userKeyInfo(user.id),
    providers: await savedProvidersView(user.id),
    rules: await aiRules(user, workspaceId || undefined),
    status: await aiStatus(user, workspaceId || undefined),
    instance: {
      enabled: instance.enabled,
      userProviders: instance.userProviders,
      provider: !!instance.provider,
      features: Object.fromEntries(AI_FEATURE_IDS.map((id) => [id, instance.features[id] !== false])),
      device: instance.device,
      // Whether the administration's instructions go along (#1457) – not their text.
      instructions: !!instance.instructions,
    },
  };
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await params;
    const url = new URL(req.url);
    // What is left of the AI quota (#382, lib/ai/quota.ts): the browser, and
    // API tokens with "KI und Transkription".
    if (path.length === 1 && path[0] === "quota") {
      const user = await requireUser();
      if (user.apiScope) await requireTokenAi(user);
      if (user.demo) throw new HttpError(403, AI_REASON_TEXT.demo[0]);
      return NextResponse.json(await quotaStatus(user, await aiProviderSource(user)), noStore);
    }
    const user = await signedIn();
    if (path.length === 1 && path[0] === "settings") {
      const workspace = url.searchParams.get("workspace");
      if (workspace) await requireMember(user, z.uuid().parse(workspace));
      return NextResponse.json(await settingsView(user, workspace), noStore);
    }
    if (path.length === 1 && path[0] === "access") {
      const row = url.searchParams.get("row");
      return NextResponse.json(await aiPageAccess(user, z.uuid().parse(url.searchParams.get("page")), row ? z.uuid().parse(row) : null), noStore);
    }
    if (path.length === 1 && path[0] === "block")
      return NextResponse.json(
        {
          ...(await aiBlockInfo(user, z.uuid().parse(url.searchParams.get("target")), z.enum(["page", "space"]).parse(url.searchParams.get("kind")))),
          enabled: (await instanceAiSettings()).enabled,
        },
        noStore,
      );
    if (path.length === 1 && path[0] === "admin") {
      requireAdmin(user);
      return NextResponse.json({ ...(await adminAiView()), providers: await savedProvidersView(null), ruleKinds: await modelRuleKinds(), semantic: await semanticStats() }, noStore);
    }
    // The AI quotas with the usage of a period (Administration → KI → Kontingente).
    if (path.length === 2 && path[0] === "admin" && path[1] === "quotas") {
      return NextResponse.json(await adminQuotas(user, z.enum(QUOTA_PERIODS).catch("month").parse(url.searchParams.get("period") || "month")), noStore);
    }
    // The model and the limits of one person, group or role, with its usage
    // (lib/ai/admin-rule.ts; a person's details, a group's dialog).
    if (path.length === 2 && path[0] === "admin" && path[1] === "rule")
      return NextResponse.json(await aiRuleView(user, { scope: url.searchParams.get("scope"), target: url.searchParams.get("target") }), noStore);
    // AI in a database: values waiting to be computed, and when and with
    // which model each value was computed.
    if (path.length === 2 && path[0] === "database" && path[1] === "status")
      return NextResponse.json(await aiDatabaseStatus(user, z.uuid().parse(url.searchParams.get("page"))), noStore);
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
}

const runInput = z.object({
  feature: z.enum(AI_RUN_FEATURE_IDS as [string, ...string[]]),
  workspaceId: z.uuid(),
  pageId: z.uuid().optional(),
  rowId: z.uuid().optional(),
  system: z.string().max(AI_LIMITS.maxPromptChars).optional(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).min(1).max(AI_LIMITS.maxMessages),
  maxTokens: z.number().int().min(1).max(AI_LIMITS.maxTokens).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    await checkOrigin(req);
    const { path } = await params;
    const user = await caller(path);
    // A prompt for a feature, answered as a text stream. The text is the
    // caller's own: the server loads nothing here. With pageId (and rowId)
    // the page's read rights and the AI's rules are checked (lib/ai/run.ts
    // requireAi); without it there is no page whose rules could apply – a
    // client that sends page content names the page.
    if (path.length === 1 && path[0] === "run") {
      const b = runInput.parse(await body(req, AI_LIMITS.maxPromptChars * 4 + 100_000));
      await requireMember(user, b.workspaceId);
      return await aiStreamResponse(
        user,
        b.feature as (typeof AI_FEATURE_IDS)[number],
        { system: b.system, messages: b.messages, maxTokens: b.maxTokens, temperature: b.temperature },
        { workspaceId: b.workspaceId, pageId: b.pageId, rowId: b.rowId, signal: req.signal },
      );
    }
    // "Ask the workspace": sources in a header (base64 JSON), the answer as
    // a text stream like /api/ai/run.
    if (path.length === 1 && path[0] === "ask") {
      const b = askInput.parse(await body(req, 200_000));
      await requireMember(user, b.workspaceId);
      const prepared = await prepareAsk(user, b, req.signal);
      const sources = Buffer.from(JSON.stringify(prepared.sources)).toString("base64");
      if (prepared.nothing)
        return new Response(ct(NOTHING_FOUND[0], NOTHING_FOUND[1]), {
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Flowplan-Sources": sources, "X-Content-Type-Options": "nosniff" },
        });
      const response = await aiStreamResponse(
        user,
        "ask",
        { system: prepared.system, messages: prepared.messages, maxTokens: prepared.maxTokens, temperature: 0.2 },
        { workspaceId: b.workspaceId, signal: req.signal, charged: true },
      );
      response.headers.set("X-Flowplan-Sources", sources);
      if (prepared.semantic) response.headers.set("X-Flowplan-Semantic", "1");
      // "Diese Seite" went along – in full, or cut to fit the model.
      if (prepared.page) response.headers.set("X-Flowplan-Page", prepared.page.truncated ? "truncated" : "full");
      return response;
    }
    // The conversation about the open page as suggested changes in it
    // (#135, lib/ai/page-edit.ts): only with edit rights.
    if (path.length === 2 && path[0] === "ask" && path[1] === "suggest") {
      const b = await body(req, 400_000);
      await requireMember(user, z.object({ workspaceId: z.uuid() }).parse(b).workspaceId);
      return NextResponse.json(await suggestPageEdits(user, b, req.signal), noStore);
    }
    // Page titles an answer of the writing assistant names as plain list
    // items → the pages they name (#134, lib/ai/title-links.ts).
    if (path.length === 2 && path[0] === "links" && path[1] === "resolve") {
      const b = z
        .object({ pageId: z.uuid(), titles: z.array(z.string().max(TITLE_LINK_LIMITS.titleChars * 2)).max(TITLE_LINK_LIMITS.titles) })
        .parse(await body(req, 100_000));
      const page = await requirePage(user, b.pageId);
      limitAiLookup(user.id);
      return NextResponse.json({ resolved: await resolveLinkTitles(user, { workspaceId: page.workspace_id, pageId: page.id, titles: b.titles }) }, noStore);
    }
    // AI actions: a checked preview of what the model proposes, then the
    // confirmed actions run as the person (lib/ai/actions.ts).
    if (path.length === 2 && path[0] === "actions") {
      if (path[1] === "propose")
        return NextResponse.json(await proposeActions(user, (await body(req, ACTION_LIMITS.context * 4 + 100_000)) as ProposeInput, req.signal), noStore);
      if (path[1] === "run") return NextResponse.json(await runActions(user, await body(req, 2_000_000)), noStore);
    }
    // Results from transcripts and texts (#1317, lib/ai/results.ts): the
    // suggestions to review, then the accepted ones written as the person.
    if (path.length === 2 && path[0] === "results") {
      if (path[1] === "propose") return NextResponse.json(await proposeResults(user, await body(req, RESULT_LIMITS.context * 4 + 100_000), req.signal), noStore);
      if (path[1] === "run") return NextResponse.json(await runResults(user, await body(req, 2_000_000)), noStore);
    }
    // Plans in "KI fragen" (#462, lib/ai/plan-read.ts, lib/ai/plan.ts): an
    // instruction read and planned (NDJSON progress, then the checked plan),
    // the confirmed steps run as the person, and "Alles rückgängig".
    if (path.length === 1 && path[0] === "plan") return await planResponse(user, await body(req, 200_000), req.signal);
    if (path.length === 2 && path[0] === "plan") {
      if (path[1] === "run") return NextResponse.json(await runPlan(user, await body(req, 4_000_000)), noStore);
      if (path[1] === "undo") return NextResponse.json(await undoPlan(user, await body(req, 1_000_000)), noStore);
    }
    // Flashcards (lib/ai/flashcards.ts): suggestions from a page, a
    // selection, a file or text to review, then the confirmed cards added.
    if (path.length === 2 && path[0] === "flashcards") {
      if (path[1] === "propose")
        return NextResponse.json(await proposeFlashcards(user, (await body(req, FLASHCARD_LIMITS.textChars * 4 + 200_000)) as ProposeCardsInput, req.signal), noStore);
      if (path[1] === "add") return NextResponse.json(await addFlashcards(user, await body(req, 2_000_000)), noStore);
    }
    // Quick capture (desktop app): where a text belongs, as chips to accept
    // – from the instance's AI, or the prompt for the Mac's on-device model
    // and the check of its answer (lib/ai/capture-suggest.ts).
    if (path.length === 2 && path[0] === "capture") {
      if (path[1] === "suggest") return NextResponse.json(await suggestCapture(user, await body(req, SUGGEST_LIMITS.text * 4 + 10_000), req.signal), noStore);
      if (path[1] === "check") return NextResponse.json(await checkDeviceSuggestion(user, await body(req, 50_000)), noStore);
      // "Text verbessern" with the shorthand kept (lib/ai/capture-improve.ts, #172).
      if (path[1] === "improve") return NextResponse.json(await improveCapture(user, await body(req, IMPROVE_LIMITS.text * 3 * 4 + 10_000), req.signal), noStore);
    }
    // "Eingang sortieren" (#940, lib/ai/inbox-sort.ts): destination, title
    // and cleaned-up text for one item of the capture inbox, as a proposal.
    if (path.length === 2 && path[0] === "inbox" && path[1] === "suggest")
      return NextResponse.json(await suggestInboxSort(user, await body(req, 10_000), req.signal), noStore);
    // AI on whiteboards (lib/ai/whiteboard.ts): themes for notes, a summary
    // page, a mind map or flowchart from a description, notes → properties.
    if (path.length === 2 && path[0] === "whiteboard") {
      const b = await body(req, 200_000);
      if (path[1] === "cluster") return NextResponse.json(await clusterNotes(user, b, req.signal), noStore);
      if (path[1] === "summarize") return NextResponse.json(await summarizeBoard(user, b, req.signal), noStore);
      if (path[1] === "generate") return NextResponse.json(await generateStructure(user, b, req.signal), noStore);
      if (path[1] === "split") return NextResponse.json(await splitNotes(user, b, req.signal), noStore);
    }
    // "Titel mit KI vorschlagen" (#805, lib/ai/titles.ts): titles to pick from,
    // nothing renamed here.
    if (path.length === 1 && path[0] === "titles") return NextResponse.json(await suggestTitles(user, await body(req, 10_000), req.signal), noStore);
    // The feature assistant's free text (#838, lib/ai/feature-suggest.ts):
    // a proposal of building blocks, nothing switched here.
    if (path.length === 1 && path[0] === "features") return NextResponse.json(await suggestFeatures(user, await body(req, 10_000), req.signal), noStore);
    // Handwriting of a lasso selection → text (lib/ai/handwriting.ts).
    if (path.length === 1 && path[0] === "handwriting")
      return NextResponse.json(await recognizeHandwriting(user, await body(req, HANDWRITING_BODY_LIMIT), req.signal), noStore);
    // An image, a lasso or whiteboard selection → its text or the answer to
    // a free prompt (#1536, lib/ai/picture.ts).
    if (path.length === 1 && path[0] === "picture") return NextResponse.json(await askPicture(user, await body(req, PICTURE_BODY_LIMIT), req.signal), noStore);
    // The workflow AI builder (lib/workflows/ai-builder.ts): a sentence → a draft graph to review.
    if (path.length === 2 && path[0] === "workflow" && path[1] === "draft") return NextResponse.json(await aiDraftWorkflow(user, await body(req, 20_000), req.signal), noStore);
    // "Mit KI erstellen" on dashboards (#1277, lib/ai/dashboard-builder.ts):
    // a description → tiles to review, nothing saved here.
    if (path.length === 2 && path[0] === "dashboard" && path[1] === "propose") return NextResponse.json(await proposeDashboard(user, await body(req, 100_000), req.signal), noStore);
    // The AI in the Flowlet editor (#1318, lib/ai/flowlet-builder.ts): a
    // description → the person's draft, nothing published.
    if (path.length === 1 && path[0] === "flowlet") return NextResponse.json(await aiFlowlet(user, await body(req, 16 * 1024 * 1024), req.signal), noStore);
    // AI in databases.
    if (path.length === 2 && path[0] === "database") {
      if (path[1] === "propose") {
        const b = z.object({ workspaceId: z.uuid(), description: z.string().trim().min(3).max(2000) }).parse(await body(req, 20_000));
        return NextResponse.json({ proposal: await proposeDatabase(user, b.workspaceId, b.description, req.signal) }, noStore);
      }
      if (path[1] === "cell") {
        const b = z
          .object({ pageId: z.uuid(), fieldId: z.string().min(1).max(500), rowId: z.uuid(), mode: z.enum(["compute", "fill"]) })
          .parse(await body(req, 10_000));
        return NextResponse.json(await runAiCell(user, b.pageId, b.fieldId, b.rowId, b.mode, req.signal), noStore);
      }
      if (path[1] === "queue") return NextResponse.json(await queueAiCells(user, await body(req, 100_000)), noStore);
    }
    // The writing assistant: an action on the selection or a free prompt;
    // the prompt is built on the server (lib/ai/write.ts).
    if (path.length === 1 && path[0] === "write")
      return await aiWriteResponse(user, await body(req, (WRITE_LIMITS.maxText + WRITE_LIMITS.maxInstruction) * 4 + 10_000), req.signal);
    // A summary of a page, record, database view or transcript; the content
    // is loaded on the server (lib/ai/summarize.ts).
    if (path.length === 1 && path[0] === "summarize")
      return await aiSummaryResponse(user, await body(req, SUMMARY_LIMITS.maxText * 4 + 20_000 * 40), req.signal);
    // A journal's week or month as a review (#170, lib/ai/journal-summary.ts);
    // the days are loaded on the server.
    if (path.length === 1 && path[0] === "journal-summary") return await aiJournalSummaryResponse(user, await body(req, 10_000), req.signal);
    // The person's own provider (as saved): test it, list its models – or,
    // with a "provider" in the body, the models of the one typed in the form
    // (#290, draftProviderConfig: same reach, saved key only for the saved address).
    if (path.length === 1 && (path[0] === "test" || path[0] === "models")) {
      limitAiSetup(user.id);
      if (path[0] === "models") return NextResponse.json({ models: await listModels(await modelsConfig(req, user, "user"), req.signal) }, noStore);
      return NextResponse.json(await testConnection(built(await userProviderConfig(user)), req.signal), noStore);
    }
    // The administration: the instance provider as saved (models: or as typed).
    if (path.length === 2 && path[0] === "admin") {
      requireAdmin(user);
      limitAiSetup(user.id);
      if (path[1] === "models") return NextResponse.json({ models: await listModels(await modelsConfig(req, user, "instance"), req.signal) }, noStore);
      const config = built(await instanceProviderConfig());
      if (path[1] === "test") return NextResponse.json(await testConnection(config, req.signal), noStore);
      // Downloading a model into Ollama: progress as JSON lines.
      if (path[1] === "pull") {
        const { model } = z
          .object({ model: z.string().trim().min(1).max(200).regex(/^[\w.\-:/@]+$/, "Ungültiger Modellname.") })
          .parse(await body(req, 10_000));
        const progress = pullModel(config, model, req.signal)[Symbol.asyncIterator]();
        const first = await progress.next();
        const encoder = new TextEncoder();
        const line = (data: unknown) => encoder.encode(JSON.stringify(data) + "\n");
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            if (first.done) {
              c.enqueue(line({ status: "success" }));
              c.close();
            } else c.enqueue(line(first.value));
          },
          async pull(c) {
            if (first.done) return;
            try {
              const next = await progress.next();
              if (next.done) return c.close();
              c.enqueue(line(next.value));
            } catch (e) {
              if (!req.signal.aborted) c.enqueue(line({ error: e instanceof HttpError ? e.message : "Herunterladen fehlgeschlagen." }));
              c.close();
            }
          },
          cancel() {
            void progress.return?.(undefined);
          },
        });
        return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
      }
    }
    throw new HttpError(404, "Nicht gefunden.");
  } catch (e) {
    return error(e);
  }
}
