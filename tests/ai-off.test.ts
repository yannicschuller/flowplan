// The AI switched off in Funktionen hides everything AI (#1374): the
// settings' AI sections and parts (modules/settings-kit/settings-ai.ts), every AI entry point
// (aiUsable and the device route ask modules/feature-modules/feature-modules-client.ts) – by the
// person, the workspace's owners or the instance. The list below names every
// component that talks to the AI and the gate it sits behind, so a new entry
// point has to say how it hides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AiStatus } from "../modules/shared/features";
import type { FeatureModulesBoot } from "../modules/shared/feature-modules-types";
import type { DeviceAvailability } from "../modules/ui/device";

const { settingsWithoutAi, AI_ONLY_SECTIONS, AI_ENTRIES } = await import("../modules/settings-kit/settings-ai");
const { SETTINGS_SECTIONS } = await import("../modules/settings-kit/settings-sections");
const { setFeatureModulesFromServer, moduleShown } = await import("../modules/feature-modules/feature-modules-client");
const { aiUsable } = await import("../modules/ai/client");
const { aiRoute } = await import("../modules/ui/device");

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
  const ok = { ok: true };
  const status: AiStatus = {
    enabled: true,
    provider: null,
    scope: "all",
    userProviders: true,
    excludedPages: [],
    features: { write: ok, summarize: ok, ask: ok, actions: ok, titles: ok, links: ok, database: ok, dashboards: ok, flashcards: ok, workflows: ok, assistant: ok, whiteboard: ok, handwriting: ok, images: ok, flowlets: ok },
    device: { mode: "prefer", features: { write: true }, excludedPages: [] },
  };
  const device: DeviceAvailability = { available: true, languages: ["de", "en"] };
  const boots: Partial<FeatureModulesBoot>[] = [{ hidden: ["ai"], own: true }, { workspaceOff: ["ai"] }, { off: ["ai"] }];
  assert.equal(aiUsable(status, "write"), true);
  for (const boot of boots) {
    setFeatureModulesFromServer(boot);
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
const OPENED_BY = new Map(Object.entries({
  "modules/ai/ui/ai-actions.tsx": "modules/ai/ui/ai-writer.tsx",
  "modules/ai/ui/ai-database.tsx": "modules/screens/ui/database-view.tsx",
  // Also from the lasso's bar (ink-selection-bar.tsx) and the board's
  // (whiteboard/ai-panel.tsx), each with its own gate.
  "modules/editor-kit/ui/ai-picture.tsx": "modules/screens/ui/editor.tsx",
  "modules/ai/ui/ai-plan.tsx": "modules/ai/ui/ai-ask.tsx",
  "modules/ai/ui/ai-quota-bars.tsx": "modules/settings/ui/user/usage.tsx",
  "modules/admin/ui/ai-quota.tsx": "modules/settings/ui/user/usage.tsx",
  "modules/ai/ui/ai-results.tsx": "modules/meetings/ui/meeting-block.tsx",
  // The section "KI" (left out by modules/settings-kit/settings-ai.ts); its AiBlockToggle in
  // the share dialog and the space settings is a protection, not a feature:
  // it shows only while the AI may read anything (GET /api/ai/block).
  "modules/ai/ui/ai-settings.tsx": "modules/settings/ui/settings.tsx",
  "modules/ai/ui/ai-title-suggest.tsx": "modules/screens/ui/database-view.tsx",
  "modules/home/ui/dashboard-ai.tsx": "modules/home/ui/dashboard-view.tsx",
  "modules/feature-modules/ui/feature-assistant.tsx": "modules/settings/ui/user/feature-modules.tsx",
  "modules/notebooks/ui/ink/ai-convert.tsx": "modules/notebooks/ui/ink/ink-selection-bar.tsx",
  "modules/journal/ui/journal-ai-summary.tsx": "modules/journal/ui/journal-parts.tsx",
  "modules/study/ui/ai-cards.tsx": "modules/study/ui/database-study.tsx",
  "modules/workflows/ui/start.tsx": "modules/workflows/ui/workflow-view.tsx",
}));
const ADMIN = /^modules\/settings\/ui\/admin\//;

function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(join(root, path)).isDirectory() ? files(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

test("every AI entry point asks the switch", () => {
  const talking = files("modules").filter((f) => /\/api\/ai\/|streamAiFrom|from "@\/modules\/ai\/client"/.test(read(f)));
  assert.ok(talking.length > 20);
  for (const file of talking) {
    if (ADMIN.test(file)) continue;
    if (GATE.test(read(file))) continue;
    const opener = OPENED_BY.get(file);
    assert.ok(opener, `${file} talks to the AI without a gate: check the switch (aiUsable, useAiAvailability, useModuleShown("ai")) or name its opener here`);
    assert.match(read(opener), GATE, `${file}: its opener ${opener} has no gate`);
  }
  // The app hands the AI's status to its entry points only while it is on.
  const app = read("modules/app-shell/ui/workspace-app.tsx");
  // The fork's shell keeps its preferences in use-shell-preferences.ts.
  assert.match(read("modules/app-shell/ui/preferences/use-shell-preferences.ts"), /const uiAi = featureShown\("ai"\) \? boot\.ai : undefined;/);
  assert.match(app, /<AiProvider status=\{uiAi \|\| null\}/);
});

test("the settings' panels leave the AI's parts out", () => {
  assert.match(read("modules/settings/ui/settings.tsx"), /aiShown \? own : settingsWithoutAi\(own\)/);
  for (const file of [
    "modules/settings/ui/user/usage.tsx",
    "modules/settings/ui/previews.tsx",
    "modules/settings/ui/start.tsx",
    "modules/auth/ui/integration-settings.tsx",
    "modules/admin/ui/limits-notice.tsx",
  ])
    assert.match(read(file), /useModuleShown\("ai"\)/, file);
  assert.match(read("modules/settings/ui/user/feature-modules.tsx"), /moduleShownIn\(state\.effective, "ai"\) && \(\s*<SettingRow\s+anchor="feature-assistant"/);
  assert.match(read("modules/capture/ui/inbox-sort.tsx"), /moduleShown\("ai"\) \? next : \{ \.\.\.next, ai: false \}/);
});
