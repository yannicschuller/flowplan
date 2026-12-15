import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { boardInsert, boardView } from "./whiteboard-ui";
import type { JsonValue } from "../../modules/shared/json-value";

// The right-docked panels of a whiteboard (#722): frames, the shape library
// and planning poker share the right edge – opening one closes the others;
// a running estimation steps aside and comes back once nothing else is open.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the right-docked whiteboard panels are mutually exclusive", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The docked panels: wide windows (phones show sheets).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const post = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await post({ action: "profile.onboarded" });
  const board = await post({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Docks ${Date.now()}`, kind: "whiteboard" });
  const data = await (await page.request.get(`/api/pages/${board.id}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const key = randomUUID();
  const add = (id: string, props: Record<string, JsonValue | undefined>) => {
    const map = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(props)) map.set(k, v);
    doc.getMap("items").set(id, map);
  };
  add(randomUUID(), { type: "frame", x: 0, y: 0, w: 500, h: 360, z: -1, text: "Rahmen A" });
  add(key, { type: "sticky", x: 40, y: 60, w: 180, h: 180, z: 1, text: "Schätz mich" });
  await post({ action: "whiteboard.sync", pageId: board.id, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });

  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-frame")).toBeVisible();
  const frames = wb.getByRole("complementary", { name: "Rahmen" });
  const library = wb.getByRole("dialog", { name: "Formenbibliothek" });
  const poker = wb.getByRole("region", { name: "Schätzen" });

  // Frames, then the library: the frames panel closes.
  await boardView(wb, "Rahmenübersicht");
  await expect(frames).toBeVisible();
  await boardInsert(wb, "Formenbibliothek");
  await expect(library).toBeVisible();
  await expect(frames).toHaveCount(0);
  // And back: the frames panel closes the library.
  await boardView(wb, "Rahmenübersicht");
  await expect(frames).toBeVisible();
  await expect(library).toHaveCount(0);

  // An estimation starts (here from another person): poker takes the edge.
  const api = (body: Record<string, JsonValue | undefined>) => page.request.post(`/api/whiteboards/${board.id}/facilitation`, { headers: { origin }, data: body });
  expect((await api({ action: "estimate.start", items: [key], deck: { kind: "tshirt", values: ["XS", "S", "M", "L", "XL"] } })).ok()).toBe(true);
  await expect(poker).toBeVisible({ timeout: 15_000 });
  await expect(frames).toHaveCount(0);
  // The library pushes poker aside; closing it brings poker back.
  await boardInsert(wb, "Formenbibliothek");
  await expect(library).toBeVisible();
  await expect(poker).toHaveCount(0);
  await library.getByRole("button", { name: "Formenbibliothek schließen" }).click();
  await expect(library).toHaveCount(0);
  await expect(poker).toBeVisible();
  // Never two at once.
  const docked = wb.locator(".wb-side-panel, .wb-library, .wb-poker");
  await expect(docked).toHaveCount(1);

  expect((await api({ action: "estimate.end" })).ok()).toBe(true);
  await expect(poker).toHaveCount(0, { timeout: 15_000 });
  expect(errors).toEqual([]);
  await post({ action: "page.delete", pageId: board.id });
});
