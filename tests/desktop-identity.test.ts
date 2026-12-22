// The desktop app's instance rail (flowplan-desktop #12, desktop 1.5.0):
// what the workspace reports through FlowplanDesktop.identity
// (modules/workspaces/desktop-identity.ts) and the image address the app fetches
// (GET /api/workspace-icon/<id>, modules/workspaces/workspace-icon-file.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellSource } from "./helpers/shell-source";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  flushDesktopIdentity,
  identityBridge,
  identityWorkspace,
  resetDesktopIdentity,
  setIdentityCall,
  setIdentityDnd,
  setIdentityWorkspace,
  type DesktopIdentity,
} from "../modules/workspaces/desktop-identity";
import { workspaceIconFile, workspaceIconVersion } from "../modules/workspaces/workspace-icon";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const ID = "0b9a0d8e-6f43-4b8a-9a55-3c1d2f6f7a10";
const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64")}`;
const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString("base64")}`;

test("the workspace's part: emoji, library symbol with its drawing, uploaded image as a same-origin path, accent", () => {
  assert.deepEqual(identityWorkspace({ id: ID, name: "Team", icon: "🚀" }, "#3B3FD8"), { name: "Team", icon: "🚀", accent: "#3b3fd8" });
  assert.deepEqual(identityWorkspace({ id: ID, name: "Team", icon: "icon:House:#337ea9" }, null, SVG), {
    name: "Team",
    icon: "icon:House:#337ea9",
    iconSvg: SVG,
    accent: null,
  });
  // Not drawn (or not an SVG data URL, or too long): the symbol alone, the app falls back.
  assert.equal(identityWorkspace({ id: ID, name: "T", icon: "icon:House:#337ea9" }, null, "https://example.com/x.svg").iconSvg, undefined);
  assert.equal(identityWorkspace({ id: ID, name: "T", icon: "icon:House:#337ea9" }, null, SVG + "A".repeat(9000)).iconSvg, undefined);
  const image = identityWorkspace({ id: ID, name: "T", icon: PNG }, "#ff0000");
  assert.equal(image.icon, null);
  assert.equal(image.iconImage, `/api/workspace-icon/${ID}?v=${workspaceIconVersion(PNG)}`);
  assert.ok(image.iconImage!.startsWith("/"), "a path on the instance, never another origin");
  // A letter, nothing or something invalid: no symbol (the app's initials).
  for (const icon of ["", null, "F", "icon:Nope:#000000", "<b>x</b>"]) assert.equal(identityWorkspace({ id: ID, name: "T", icon }, null).icon, null);
  // Only #rrggbb as accent; long names are cut.
  assert.equal(identityWorkspace({ id: ID, name: "T", icon: "" }, "red").accent, null);
  assert.equal([...identityWorkspace({ id: ID, name: "ä".repeat(200), icon: "" }, null).name].length, 80);
});

test("the image's version follows the image; the endpoint's bytes and type", () => {
  assert.match(workspaceIconVersion(PNG), /^[0-9a-f]{8}$/);
  assert.notEqual(workspaceIconVersion(PNG), workspaceIconVersion(PNG.slice(0, -2) + "BB"));
  const file = workspaceIconFile(PNG)!;
  assert.equal(file.mime, "image/png");
  assert.deepEqual([...file.data], [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  for (const icon of ["🚀", "icon:House:#337ea9", "", null, "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PGI+"]) assert.equal(workspaceIconFile(icon), null);
  const route = read("app/api/[...path]/handler.ts");
  assert.match(route, /path\[0\] === "workspace-icon"\) \{\s*const file = await workspaceIconOf\(user, path\[1\]\);/);
  const of = read("modules/workspaces/workspace-icon-file.ts");
  assert.match(of, /await requireMember\(user, id\.data\);/);
});

test("reports once all is known, once per state, and only with a bridge of version 1", async () => {
  resetDesktopIdentity();
  const reports: DesktopIdentity[] = [];
  const app = { identity: { version: 1, report: (s: DesktopIdentity) => {
    reports.push(structuredClone(s));
  } } };
  // No workspace yet: nothing.
  setIdentityCall(true);
  assert.equal(flushDesktopIdentity(app), false);
  setIdentityWorkspace(identityWorkspace({ id: ID, name: "Team", icon: "🚀" }, "#3b3fd8"));
  assert.equal(flushDesktopIdentity(app), true);
  assert.deepEqual(reports, [{ version: 1, workspace: { name: "Team", icon: "🚀", accent: "#3b3fd8" }, call: true, dnd: false }]);
  // The same again: not sent twice.
  assert.equal(flushDesktopIdentity(app), false);
  setIdentityDnd(true);
  setIdentityCall(false);
  assert.equal(flushDesktopIdentity(app), true);
  assert.deepEqual(reports[1], { version: 1, workspace: { name: "Team", icon: "🚀", accent: "#3b3fd8" }, call: false, dnd: true });
  // Browsers, older apps, another version, a throwing app: nothing, no error.
  assert.equal(identityBridge(undefined), null);
  assert.equal(identityBridge({}), null);
  assert.equal(identityBridge({ identity: { version: 2, report: () => {} } }), null);
  setIdentityDnd(false);
  assert.equal(
    flushDesktopIdentity({
      identity: {
        version: 1,
        report: () => {
          throw new Error("gone");
        },
      },
    }),
    false,
  );
  resetDesktopIdentity();
});

test("wired into the workspace, the call and the status dialog; nothing about others", () => {
  const shell = shellSource();
  // Loaded only inside an app with the rail: the shell renders the hook's
  // component, the module comes with it.
  assert.match(shell, /\{identityRail && <DesktopIdentity workspace=\{boot\.workspace\} accent=\{boot\.uiTheme\?\.theme \? boot\.uiTheme\.theme\.tokens\.colors\.light\.accent : shownLook\?\.theme\?\.accent\} \/>\}/);
  assert.match(shell, /const identityRailHere = \(\) => !!desktopApp\(\)\?\.identity;/);
  assert.doesNotMatch(shell, /from "\.\/desktop-identity"/);
  const calls = read("modules/calls/ui/call-view-controls.tsx");
  assert.match(calls, /setIdentityCall\(true\);[\s\S]*setIdentityCall\(false\);/);
  assert.match(read("modules/chat/ui/chat-dialogs.tsx"), /window\.dispatchEvent\(new Event\(OWN_STATUS_EVENT\)\);/);
  const hook = read("modules/app-shell/ui/desktop-identity.tsx");
  // Only one's own status, and only inside the app with the bridge.
  assert.match(hook, /fetch\("\/api\/chat\/status"/);
  assert.doesNotMatch(hook, /presence/);
  assert.match(hook, /export function DesktopIdentity\([\s\S]*useDesktopIdentity\(workspace, accent\);\s*return null;/);
  assert.equal((hook.match(/if \(!desktopIdentityAvailable\(\)\) return \(\) => \{\};/g) || []).length, 2);
  assert.match(read("modules/ui/native-app.ts"), /identity\?: import\("@\/modules\/shared\/native-app-types"\)\.DesktopIdentityBridge;/);
});
