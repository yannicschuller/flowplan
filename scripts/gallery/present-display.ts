// A display with the real server's answers and nobody in front of it
// (#1479): paired, on, and opened for presenting. For the gallery's scenes
// and tests/browser/present-display.spec.ts; `api` is an administrator's.
import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";

export type FakeDisplay = { id: string; name: string; get: (path: string) => Promise<any>; post: (path: string, data: JsonMembers) => Promise<any>; remove: () => Promise<void> };
export async function fakeDisplay(api: APIRequestContext, origin: string, workspaceId: string, name: string, present = true): Promise<FakeDisplay> {
  const read = async (answer: Awaited<ReturnType<APIRequestContext["get"]>>): Promise<any> => {
    if (!answer.ok()) throw new Error(`${answer.url()} ${answer.status()} ${(await answer.text()).slice(0, 200)}`);
    return await answer.json();
  };
  const own = { headers: { origin } };
  const pairing = await read(await api.post(`${origin}/api/display/pair`, { ...own, data: { deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "en" } }));
  const act = async (data: JsonMembers) => await read(await api.post(`${origin}/api/admin/displays`, { ...own, data }));
  const base = { name, kind: "room", roomId: null, zone: "Europe/Berlin" };
  const { paired: id } = await act({ action: "pair", code: pairing.code, workspaceId, ...base });
  const { token } = await read(await api.post(`${origin}/api/display/pair/poll`, { ...own, data: { pairId: pairing.pairId, secret: pairing.secret } }));
  const headers = { authorization: `Bearer ${token}` };
  const display: FakeDisplay = {
    id,
    name,
    get: async (path) => await read(await api.get(`${origin}/api/display/${path}`, { headers })),
    post: async (path, data) => await read(await api.post(`${origin}/api/display/${path}`, { headers, data })),
    remove: async () => {
      await act({ action: "remove", id });
    },
  };
  await display.post("heartbeat", { appVersion: "1.5.0", osVersion: "19.1", showing: "welcome", uptime: 60, error: null });
  await act({ action: "save", id, ...base, appearance: "dark", lang: "en", present });
  return display;
}
