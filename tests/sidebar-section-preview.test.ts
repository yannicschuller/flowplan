// A sidebar section's first entries and "View all" (modules/app-shell/ui/sidebar/sidebar-section-preview.tsx).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { installDom } from "./helpers/dom-window";

async function mount(t: TestContext, props: { items: string[]; limit: number | undefined; total?: number; keep?: (item: string) => boolean }) {
  installDom(t);
  document.documentElement.lang = "en";
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT"));
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SidebarSectionPreview } = await import("../modules/app-shell/ui/sidebar/sidebar-section-preview");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const opened: string[] = [];
  await act(async () =>
    root.render(
      h(SidebarSectionPreview<string>, {
        ...props,
        onViewAll: () => opened.push("all"),
        itemKey: (item) => item,
        renderItem: (item, index) => h("span", { "data-item": item }, `${index + 1}. ${item}`),
      }),
    ),
  );
  // Unmounted while the DOM is still there (its teardown is the first after hook).
  const unmount = () => act(async () => root.unmount());
  return { host, opened, act, unmount };
}

test("the first `limit` entries, then View all, which opens the whole section", async (t) => {
  const { host, opened, act, unmount } = await mount(t, { items: ["a", "b", "c", "d", "e", "f", "g"], limit: 5 });
  assert.deepEqual(
    [...host.querySelectorAll("[data-item]")].map((el) => el.textContent),
    ["1. a", "2. b", "3. c", "4. d", "5. e"],
  );
  const button = host.querySelector("button");
  assert.equal(button?.textContent, "View all");
  await act(async () => button?.click());
  assert.deepEqual(opened, ["all"]);
  await unmount();
});

test("no View all while every entry shows; a total beyond the loaded entries shows it", async (t) => {
  const short = await mount(t, { items: ["a", "b", "c"], limit: 5 });
  assert.equal(short.host.querySelectorAll("[data-item]").length, 3);
  assert.equal(short.host.querySelector("button"), null);
  const partial = await mount(t, { items: ["a", "b"], limit: 5, total: 63_000 });
  assert.equal(partial.host.querySelectorAll("[data-item]").length, 2);
  assert.equal(partial.host.querySelector("button")?.textContent, "View all");
  await short.unmount();
  await partial.unmount();
});

test("a kept entry past the limit shows in its place, numbered by its place; no limit lists all", async (t) => {
  const kept = await mount(t, { items: ["a", "b", "c", "d", "e", "f", "g"], limit: 3, keep: (item) => item === "f" });
  assert.deepEqual(
    [...kept.host.querySelectorAll("[data-item]")].map((el) => el.textContent),
    ["1. a", "2. b", "3. c", "6. f"],
  );
  assert.equal(kept.host.querySelector("button")?.textContent, "View all");
  const all = await mount(t, { items: ["a", "b", "c", "d", "e", "f", "g"], limit: undefined });
  assert.equal(all.host.querySelectorAll("[data-item]").length, 7);
  assert.equal(all.host.querySelector("button"), null);
  await kept.unmount();
  await all.unmount();
});
