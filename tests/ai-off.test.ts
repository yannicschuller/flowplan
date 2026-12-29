// The AI switched off in Funktionen hides everything AI (#1374): the
// settings' AI sections and parts (lib/settings-ai.ts), every AI entry point
// (aiUsable and the device route ask lib/feature-modules-client.ts) – by the
// person, the workspace's owners or the instance. The list below names every
// component that talks to the AI and the gate it sits behind, so a new entry
// point has to say how it hides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AiStatus } from "../lib/ai/features";

const { settingsWithoutAi, AI_ONLY_SECTIONS, AI_ENTRIES } = await import("../lib/settings-ai");
const { SETTINGS_SECTIONS } = await import("../lib/settings-sections");
const { setFeatureModulesFromServer, moduleShown } = await import("../lib/feature-modules-client");
const { aiUsable } = await import("../lib/ai/client");
const { aiRoute } = await import("../lib/ai/device");

const root = new URL("..", import.meta.url).pathname;
const read = (file: string) => readFileSync(join(root, file), "utf8");

test("the settings without the AI: no AI section, no AI part, no AI in the names", () => {
  const off = settingsWithoutAi(SETTINGS_SECTIONS);
  for (const id of AI_ONLY_SECTIONS) assert.equal(off.find((s) => s.area === "settings" && s.id === id), undefined, id);
  for (const [id, anchors] of Object.entries(AI_ENTRIES)) {
    const section = off.find((s) => s.area === "settings" && s.id === id);
    assert.ok(section, id);
    for (const anchor of anchors) assert.equal(section!.entries?.some((e) => e.anchor === anchor), false, `${id}/${anchor}`);
  }
  for (const s of off.filter((s) => s.area === "settings")) {
    assert.doesNotMatch(s.title.de, /\bKI\b/, s.id);
    assert.doesNotMatch(s.title.en, /\bAI\b/, s.id);
  }
  // The non-AI parts stay: storage, the API tokens, the feature cards.
  assert.ok(off.find((s) => s.id === "usage")?.entries?.some((e) => e.anchor === "storage"));
  assert.ok(off.find((s) => s.id === "api")?.entries?.some((e) => e.anchor === "tokens"));
  assert.ok(off.find((s) => s.id === "features")?.entries?.some((e) => e.anchor === "modules"));
  // The administration sets the instance's AI up: its sections stay.
  assert.deepEqual(
    off.filter((s) => s.area === "admin").map((s) => s.id),
    SETTINGS_SECTIONS.filter((s) => s.area === "admin").map((s) => s.id),
  );
});

test("no AI feature is usable while the AI is switched off – by the person, the workspace or the instance", () => {
  const status = {
    enabled: true,
    excludedPages: [],
    features: { write: { ok: true }, ask: { ok: true }, whiteboard: { ok: true } },
    device: { mode: "prefer", features: { write: true }, excludedPages: [] },
  } as unknown as AiStatus;
  const device = { available: true, languages: ["de", "en"] } as never;
  assert.equal(aiUsable(status, "write"), true);
  for (const boot of [{ hidden: ["ai"], own: true }, { workspaceOff: ["ai"] }, { off: ["ai"] }]) {
    setFeatureModulesFromServer(boot as never);
    assert.equal(moduleShown("ai"), false, JSON.stringify(boot));
    for (const feature of ["write", "ask", "whiteboard"] as const) assert.equal(aiUsable(status, feature), false, feature);
    assert.equal(aiRoute({ status, feature: "write", device, locale: "de" }).availability, "hidden", "not on the device either");
    setFeatureModulesFromServer({ hidden: [], own: true });
    assert.equal(aiUsable(status, "write"), true, "back on");
  }
});

// Every component that talks to the AI (its client, its endpoints), with
// the gate it sits behind: its own check, or the component that opens it.
const GATE = /aiUsable\(|useAiAvailability\(|useAiRoute\(|useAi\(\)|moduleShown\(|useModuleShown\(|moduleShownIn\(/;
const OPENED_BY: Record<string, string> = {
  "components/ai-actions.tsx": "components/ai-writer.tsx",
  "components/ai-database.tsx": "components/database-view.tsx",
  // Also from the lasso's bar (ink-selection-bar.tsx) and the board's
  // (whiteboard/ai-panel.tsx), each with its own gate.
  "components/ai-picture.tsx": "components/editor.tsx",
  "components/ai-plan.tsx": "components/ai-ask.tsx",
  "components/ai-quota-bars.tsx": "components/settings/user/usage.tsx",
  "components/ai-quota.tsx": "components/settings/user/usage.tsx",
  "components/ai-results.tsx": "components/meeting-block.tsx",
  // The section "KI" (left out by lib/settings-ai.ts); its AiBlockToggle in
  // the share dialog and the space settings is a protection, not a feature:
  // it shows only while the AI may read anything (GET /api/ai/block).
  "components/ai-settings.tsx": "components/settings.tsx",
  "components/ai-title-suggest.tsx": "components/database-view.tsx",
  "components/dashboard-ai.tsx": "components/dashboard-view.tsx",
  "components/feature-assistant.tsx": "components/settings/user/feature-modules.tsx",
  "components/ink/ai-convert.tsx": "components/ink/ink-selection-bar.tsx",
  "components/journal-ai-summary.tsx": "components/journal-parts.tsx",
  "components/study/ai-cards.tsx": "components/database-study.tsx",
  "components/workflow/start.tsx": "components/workflow/workflow-view.tsx",
};
const ADMIN = /^components\/settings\/admin\//;

function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? files(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

test("every AI entry point asks the switch", () => {
  const talking = files("components").filter((f) => /\/api\/ai\/|streamAiFrom|from "@\/lib\/ai\/client"/.test(read(f)));
  assert.ok(talking.length > 20);
  for (const file of talking) {
    if (ADMIN.test(file)) continue;
    if (GATE.test(read(file))) continue;
    const opener = OPENED_BY[file];
    assert.ok(opener, `${file} talks to the AI without a gate: check the switch (aiUsable, useAiAvailability, useModuleShown("ai")) or name its opener here`);
    assert.match(read(opener), GATE, `${file}: its opener ${opener} has no gate`);
  }
  // The app hands the AI's status to its entry points only while it is on.
  const app = read("components/workspace-app.tsx");
  assert.match(app, /const uiAi = featureShown\("ai"\) \? boot\.ai : undefined;/);
  assert.match(app, /<AiProvider status=\{uiAi \|\| null\}/);
});

test("the settings' panels leave the AI's parts out", () => {
  assert.match(read("components/settings.tsx"), /aiShown \? apps : settingsWithoutAi\(apps\)/);
  for (const file of [
    "components/settings/user/usage.tsx",
    "components/settings/previews.tsx",
    "components/settings/start.tsx",
    "components/integration-settings.tsx",
    "components/limits-notice.tsx",
  ])
    assert.match(read(file), /useModuleShown\("ai"\)/, file);
  assert.match(read("components/settings/user/feature-modules.tsx"), /moduleShownIn\(state\.effective, "ai"\) && \(\s*<SettingRow\s+anchor="feature-assistant"/);
  assert.match(read("components/inbox-sort.tsx"), /moduleShown\("ai"\) \? next : \{ \.\.\.next, ai: false \}/);
});
