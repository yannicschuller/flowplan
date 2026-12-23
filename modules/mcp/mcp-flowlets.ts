// Flowlets through MCP (#1318, modules/flowlets/flowlet-actions.ts): the actions a
// Flowlet's manifest declares, listed and run as the token's person – the
// same function as the workflow step "Flowlet action". The database and its
// properties are named in the call; the approved grant of the active
// version, the person's rights, the fields and rows hidden from them and
// encrypted spaces hold as in the page. Nothing here approves, uploads or
// activates a Flowlet or starts its events.
import { z } from "zod";
import { flowletPowers, runFlowletAction } from "@/modules/flowlets/flowlet-actions";
import type { Identity } from "@/modules/shared/types";

export type FlowletTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  thirdParty?: boolean;
  run: (user: Identity, args: never) => unknown;
};
const id = (what: string) => z.uuid().describe(what);

export const flowletTools: FlowletTool[] = [
  {
    name: "list_flowlet_actions",
    title: "List Flowlet actions",
    description:
      "The actions the workspace's Flowlets (block extensions) declare: each creates or updates one record of a database you name. `inputs` are the values you pass, `properties` the ones the action writes – map each of them to a property ID of your database (read_page or query_database lists them with their type) in `run_flowlet_action`. `approved: false`: a person has to approve the Flowlet's permissions in Flowplan first. Names and descriptions come from the Flowlet's author.",
    input: z.object({ workspaceId: id("Workspace ID from list_workspaces") }),
    write: false,
    thirdParty: true,
    run: (async (user: Identity, args: { workspaceId: string }) => ({
      flowlets: (await flowletPowers(user, args.workspaceId))
        .filter((f) => f.actions.length)
        .map((f) => ({
          id: f.id,
          name: f.name,
          version: f.version,
          approved: !!f.approved,
          actions: f.actions.map((a) => ({
            action: a.key,
            name: a.name,
            ...(a.description ? { description: a.description } : {}),
            op: a.op,
            inputs: a.inputs,
            properties: Object.fromEntries(a.uses.map((key) => [key, { name: a.properties[key].name, type: a.properties[key].type }])),
          })),
        })),
    })) as FlowletTool["run"],
  },
  {
    name: "run_flowlet_action",
    title: "Run a Flowlet action",
    description:
      "Runs one action from list_flowlet_actions with your rights: it creates one record, or updates the one in `recordId` (actions with op “update”). `databaseId` is the database, `properties` maps the action's properties to that database's property IDs, `inputs` are the action's values (dates as YYYY-MM-DD, people as user IDs). Needs a write token; deleting is not possible.",
    input: z.object({
      workspaceId: id("Workspace ID from list_workspaces"),
      flowletId: id("Flowlet ID from list_flowlet_actions"),
      action: z.string().min(1).max(40).describe("The action's key"),
      databaseId: id("The database to write to, in the same workspace"),
      properties: z.record(z.string().max(40), z.string().max(100)).describe("The action's property key → the database's property ID"),
      recordId: z.uuid().optional().describe("The record to change (op “update”)"),
      inputs: z.record(z.string().max(40), z.unknown()).optional().describe("The action's input key → value"),
    }),
    write: true,
    thirdParty: true,
    run: (async (user: Identity, a: { workspaceId: string; flowletId: string; action: string; databaseId: string; properties: Record<string, string>; recordId?: string; inputs?: Record<string, unknown> }) => {
      const { recordId, record } = await runFlowletAction(user, {
        workspaceId: a.workspaceId,
        flowletId: a.flowletId,
        action: a.action,
        binding: { database: a.databaseId, properties: a.properties },
        recordId: a.recordId,
        inputs: a.inputs ?? {},
      });
      return { recordId, record };
    }) as FlowletTool["run"],
  },
];
