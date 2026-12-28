// Workflows: full members who read the page see them, editors change, test
// and activate them. Guests do not learn that a workflow exists.
import type { Area, Case } from "./matrix";
import { EDITORS, MEMBERS } from "./matrix";
import { as, made, editor, owner, version, workspace, type Content, type Who } from "./world";
import { graphOf, manual } from "./data-world";
const { id, run } = await import("../../modules/platform/db");

const READERS: readonly Who[] = MEMBERS.filter((w) => w !== "guest");
const flow = (c: Content) => ({ pageId: c.flow });

// The graph put into the draft and activated.
const active = async (c: Content, graph: ReturnType<typeof graphOf>) => {
  await as(owner, { action: "workflow.draft", pageId: c.flow, graph });
  await as(owner, { action: "workflow.activate", pageId: c.flow });
};
let current = "";
let step = "";
// A run of the owner's in this state, at the first step.
const runOf = (status: string): Case["before"] => async (c) => {
  current = id();
  step = id();
  const now = Date.now();
  await run(
    "INSERT INTO workflow_runs(id,page_id,workspace_id,version_id,runner_id,trigger_node_id,status,created_at,finished_at) VALUES(?,?,?,?,?,'n_start1',?,?,?)",
    current, c.flow, workspace, c.flowVersion, owner.id, status, now, status === "failed" ? now : null,
  );
  await run("INSERT INTO workflow_steps(id,run_id,node_id,status,due_at,created_at) VALUES(?,?,'n_step01',?,?,?)", step, current, status, now, now);
};
let approval = "";
const waits = (approvers: string[]): Case["before"] => async (c, me) => {
  await runOf("waiting")!(c, me);
  approval = id();
  await run("INSERT INTO workflow_approvals(id,step_id,run_id,page_id,approvers,message,created_at) VALUES(?,?,?,?,?,'Fine?',?)", approval, step, current, c.flow, JSON.stringify(approvers), Date.now());
};
let credential = "";
const secret = () => ({ token: id() });

export const workflows: Area = {
  "workflow.sync": { as: READERS, body: (c) => ({ ...flow(c), generation: c.flowGeneration }) },
  "workflow.draft": [
    { as: EDITORS, body: (c) => ({ ...flow(c), graph: manual("Other") }) },
    { name: "naming a page", as: EDITORS, body: (c) => ({ ...flow(c), graph: graphOf({ id: "n_start1", type: "trigger.record.created", config: { database: c.db } }) }), noMixed: "a draft may name any page; the check marks one the person does not read, and it does not run" },
  ],
  "workflow.validate": { as: EDITORS, body: flow },
  "workflow.activate": { as: EDITORS, body: flow },
  "workflow.pause": { as: EDITORS, body: flow },
  // A dry run that reaches nothing outside Flowplan.
  "workflow.test": { as: EDITORS, body: (c) => ({ ...flow(c), mode: "dry", offline: true, data: { kind: "sample" } }) },
  "workflow.run": [
    { as: EDITORS, body: flow },
    { name: "open to all members", as: READERS, before: async (c) => await active(c, manual("Step", { who: "members" })), body: flow },
  ],
  "workflow.run.cancel": { as: EDITORS, before: runOf("waiting"), body: () => ({ runId: current }) },
  "workflow.run.retry": { as: EDITORS, before: runOf("failed"), body: () => ({ runId: current }) },
  "workflow.restore": { as: EDITORS, body: (c) => ({ ...flow(c), versionId: c.flowVersion }) },
  "workflow.fromRule": {
    as: EDITORS,
    before: async (c) => {
      const rule = { id: "r1", name: "Rule", trigger: { type: "changed", field: "state", to: "Done" }, actions: [{ type: "set", field: "note", value: "x" }] };
      await as(owner, { action: "database.settings", pageId: c.db, version: await version(c.db), settings: { automations: [rule] } });
    },
    body: (c) => ({ pageId: c.db, automationId: "r1" }),
  },
  // Only the people asked decide, whatever their role – owners neither.
  "workflow.approve": [
    { name: "asked: the owner", as: ["owner"], before: waits([owner.id]), body: () => ({ approvalId: approval, decision: "approved" }) },
    { name: "asked: the editor", as: ["editor"], before: waits([editor.id]), body: () => ({ approvalId: approval, decision: "rejected" }), noHidden: "the editor does not open the private space, so nobody there is asked" },
  ],
  "workflow.hook": {
    as: EDITORS,
    before: async (c) => await as(owner, { action: "workflow.draft", ...flow(c), graph: graphOf({ id: "n_hook01", type: "trigger.webhook", config: {} }) }),
    body: (c) => ({ ...flow(c), nodeId: "n_hook01", rotate: true }),
  },
  "workflow.credential.set": { as: EDITORS, body: (c) => ({ ...flow(c), name: "API", kind: "bearer", host: "api.example.test", secret: secret() }) },
  "workflow.credential.remove": {
    as: EDITORS,
    before: async (c) => { credential = await made(owner, { action: "workflow.credential.set", ...flow(c), name: "API", kind: "bearer", host: "api.example.test", secret: secret() }); },
    body: (c) => ({ ...flow(c), id: credential }),
  },
  "workflow.import": {
    as: EDITORS,
    body: (c) => ({ ...flow(c), replace: true, data: { format: "flowplan.workflow", version: 1, title: "Imported", graph: manual("Imported"), references: {} } }),
  },
};
