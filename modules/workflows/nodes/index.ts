// The executions of the node types (modules/workflows/catalog.ts describes them).
// Not here: the two journal steps (action.journal.append, action.journal.read),
// which need the journal and the Markdown import, both above workflows; they
// register themselves from modules/import-export/nodes/journal.ts.
import { logicApproval, logicForeach, logicIf, logicSet, logicStop, logicSwitch, logicWait } from "./logic";
import { notifyChat, notifyEmail, notifyPerson } from "./notify";
import { pageAppend, pageCreate, pageMove, pageTag, taskCreate } from "./pages";
import { recordCreate, recordFind, recordReply, recordTemplate, recordUpdate } from "./records";
import { aiClassify, aiExtract, aiPrompt, aiSummarize, aiTitle } from "./ai";
import { httpRequest } from "./http";
import { pdfCreate } from "./pdf";
import { flowletAction } from "./flowlet";
import { registerNodeImpls } from "../node-registry";

export const NODE_IMPLS: Parameters<typeof registerNodeImpls>[0] = {
  "logic.if": logicIf,
  "logic.set": logicSet,
  "logic.stop": logicStop,
  "logic.switch": logicSwitch,
  "logic.foreach": logicForeach,
  "logic.wait": logicWait,
  "logic.approval": logicApproval,
  "action.record.create": recordCreate,
  "action.record.update": recordUpdate,
  "action.record.find": recordFind,
  "action.record.template": recordTemplate,
  "action.record.reply": recordReply,
  "action.flowlet.run": flowletAction,
  "action.page.create": pageCreate,
  "action.page.append": pageAppend,
  "action.page.tag": pageTag,
  "action.page.move": pageMove,
  "action.task.create": taskCreate,
  "action.pdf.create": pdfCreate,
  "notify.person": notifyPerson,
  "notify.email": notifyEmail,
  "notify.chat": notifyChat,
  "ai.summarize": aiSummarize,
  "ai.classify": aiClassify,
  "ai.extract": aiExtract,
  "ai.prompt": aiPrompt,
  "ai.title": aiTitle,
  "http.request": httpRequest,
};
// Nodes whose effect lies outside Flowplan's database (§8.4): run outside
// a transaction, then finished with the lease check. E-mail and chat are
// internal: they queue into mail_queue / webhook_deliveries in the step's
// transaction, the existing queues deliver. "PDF erzeugen" compiles for
// seconds outside the database (the Typst child) and stores afterwards.
export const EXTERNAL_NODES = new Set<string>(["ai.summarize", "ai.classify", "ai.extract", "ai.prompt", "ai.title", "http.request", "action.pdf.create"]);
// The engine and the inline walker take both from the registry
// (../node-registry.ts) instead of importing this file – it is loaded by
// the entries that run workflows (../queue.ts, modules/api/data-steps.ts,
// modules/api/workers/job-worker.ts).
registerNodeImpls(NODE_IMPLS, EXTERNAL_NODES);
