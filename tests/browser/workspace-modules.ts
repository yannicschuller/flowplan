import { expect, type APIRequestContext } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// Features a spec switches on in the demo's workspace (chat, calls,
// scheduling … – off until its owners switch them on, #836/#951): the specs
// of a worker share that workspace one after another, so what one switches
// on changes the screens of the next (the sidebar's Chat section with its
// "Allgemein", the Meetings entry). switchOn switches them on and returns
// the function that switches off again those that were off before – call it
// in afterEach, with a signed-in owner's request (the demo's, `page.request`).
export async function switchOn(owner: APIRequestContext, workspaceId: string, modules: string[], by: APIRequestContext = owner) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const boot = await (await owner.get("/api/bootstrap")).json();
  expect(boot.workspace.id, "the owner's request must show the workspace").toBe(workspaceId);
  const wasOff: string[] = boot.modules?.workspaceOff ?? [];
  const command = async (request: APIRequestContext, data: Record<string, JsonValue | undefined>) => {
    const r = await request.post("/api/command", { data: { action: "workspace.modules", workspaceId, ...data }, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await command(by, { turnOn: modules });
  const back = modules.filter((m) => wasOff.includes(m));
  return async () => {
    if (back.length) await command(owner, { turnOff: back });
  };
}
