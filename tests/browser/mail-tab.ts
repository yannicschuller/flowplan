// K-Note offers Mail as a preset of the sidebar's "+", not as a tab of its
// own (modules/shared/sidebar-layout.ts, presetTab): the mail specs add it
// to the signed-in person's layout, as choosing it from the "+" does.
import { z } from "zod";
import { expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(z.looseObject({ id: z.string(), kind: z.string() })) });

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
async function command(page: Page, data: CommandData) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}

export async function addMailTab(page: Page) {
  const base = layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
  if (base.tabs.some((tab) => tab.kind === "mail")) return;
  await command(page, {
    action: "profile.sidebarLayout",
    sidebarLayout: { ...base, tabs: [...base.tabs, { id: "mail", kind: "mail", shortcuts: [], sections: [] }] },
    base,
  });
}
