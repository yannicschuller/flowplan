// "Verwandte Seiten" and "Verlinkt von" folded below pages (#1201,
// modules/shared/discovery-folds.ts, modules/document-model/discovery-folds-server.ts,
// modules/document-model/discovery-folds-client.ts): open by default, one choice per panel for
// all pages, kept per person in the account and sent with the bootstrap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { zodOrBadRequest } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-discovery-folds-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const folds = { ...(await import("../modules/shared/discovery-folds")), ...(await import("../modules/document-model/discovery-folds-client")) };

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const rejects = async (fn: () => ReturnType<typeof command>) => await assert.rejects(fn, zodOrBadRequest);
const open = { related: false, backlinks: false };

test("stored values are read leniently: only an explicit true folds", () => {
  for (const value of [null, undefined, "", "{", "[]", 1, { related: 1, backlinks: "true" }, '{"other":true}'])
    assert.deepEqual(folds.discoveryFoldsOf(value), open, JSON.stringify(value));
  assert.deepEqual(folds.discoveryFoldsOf('{"related":true}'), { related: true, backlinks: false });
  assert.deepEqual(folds.discoveryFoldsOf({ related: false, backlinks: true, mentions: true }), { related: false, backlinks: true });
});

test("the browser's copy: primed once from the first bootstrap, then follows the server and a save", async () => {
  assert.deepEqual(folds.discoveryFolds(), open);
  folds.primeDiscoveryFolds({ related: true, backlinks: false });
  folds.primeDiscoveryFolds({ related: false, backlinks: true });
  assert.deepEqual(folds.discoveryFolds(), { related: true, backlinks: false }, "only the first bootstrap primes");
  folds.setDiscoveryFoldsFromServer(undefined);
  assert.deepEqual(folds.discoveryFolds(), { related: true, backlinks: false }, "a bootstrap without the field changes nothing");

  // A save shows at once; a bootstrap loaded meanwhile does not undo it.
  const sent: Parameters<Parameters<typeof folds.saveDiscoveryFold>[0]>[0][] = [];
  let finish = () => {};
  const saving = folds.saveDiscoveryFold(
    (body) => {
      sent.push(body);
      return new Promise<void>((resolve) => (finish = resolve));
    },
    "backlinks",
    true,
  );
  assert.deepEqual(folds.discoveryFolds(), { related: true, backlinks: true });
  folds.setDiscoveryFoldsFromServer({ related: true });
  assert.deepEqual(folds.discoveryFolds(), { related: true, backlinks: true });
  finish();
  await saving;
  assert.deepEqual(sent, [{ action: "profile.discoveryFold", panel: "backlinks", collapsed: true }]);

  // Offline: the choice holds in this tab.
  await folds.saveDiscoveryFold(() => Promise.reject(new Error("offline")), "related", false);
  assert.deepEqual(folds.discoveryFolds(), { related: false, backlinks: true });
  folds.setDiscoveryFoldsFromServer(null);
  assert.deepEqual(folds.discoveryFolds(), open);
});

test("a bootstrap asked for before a save and answered after it is asked for again", async () => {
  const { afterOwnSaves } = await import("../modules/ui/own-setting-saves");
  folds.setDiscoveryFoldsFromServer(null);
  let account = { ...open };
  let asked = 0;
  const answers: (() => void)[] = [];
  const load = () => {
    asked++;
    const read = { ...account };
    return new Promise<typeof open>((resolve) => answers.push(() => resolve(read)));
  };
  const refresh = afterOwnSaves(load).then((boot) => folds.setDiscoveryFoldsFromServer(boot));
  await folds.saveDiscoveryFold(async () => (account = { ...account, related: true }), "related", true);
  answers[0]();
  await new Promise((done) => setImmediate(done));
  assert.equal(asked, 2, "the first answer is from before the save");
  answers[1]();
  await refresh;
  assert.deepEqual(folds.discoveryFolds(), { related: true, backlinks: false });
  folds.setDiscoveryFoldsFromServer(null);
});

test("a bootstrap answered while a save is still on its way waits for it and is asked for again (#1651)", async () => {
  const { afterOwnSaves, ownSettingSave } = await import("../modules/ui/own-setting-saves");
  let note = "old",
    asked = 0,
    finish = () => {};
  const save = ownSettingSave(new Promise<void>((done) => (finish = () => ((note = "new"), done()))));
  let answer: string | null = null;
  const refresh = afterOwnSaves(async () => (asked++, note)).then((text) => (answer = text));
  await new Promise((done) => setImmediate(done));
  assert.equal(answer, null, "not the text from before the save");
  finish();
  await Promise.all([save, refresh]);
  assert.equal(answer, "new");
  assert.equal(asked, 2);
  // A failed save is passed on and holds nothing up.
  await assert.rejects(ownSettingSave(Promise.reject(new Error("offline"))), /offline/);
  assert.equal(await afterOwnSaves(async () => "next"), "next");
});

test("the command is documented for the API and the SDKs", () => {
  assert.ok(commandActionNames.includes("profile.discoveryFold"));
});

test("each person folds each panel for all pages; it comes with the bootstrap and is validated", async () => {
  const anna = await account("folds-anna"),
    ben = await account("folds-ben");
  const wid = await createWorkspace(anna.id, "Folds");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  const stored = async (user: Identity) => (await one<{ discovery_folds: string | null }>("SELECT discovery_folds FROM users WHERE id=?", user.id))?.discovery_folds;
  assert.deepEqual((await bootstrap(anna, wid)).discoveryFolds, open, "never chosen: both open");
  assert.equal(await stored(anna), null);

  assert.deepEqual(await command(anna, { action: "profile.discoveryFold", panel: "related", collapsed: true }), { discoveryFolds: { related: true, backlinks: false } });
  assert.deepEqual(await command(anna, { action: "profile.discoveryFold", panel: "backlinks", collapsed: true }), { discoveryFolds: { related: true, backlinks: true } });
  assert.deepEqual((await bootstrap(anna, wid)).discoveryFolds, { related: true, backlinks: true });
  assert.deepEqual((await bootstrap(ben, wid)).discoveryFolds, open, "only for that person");
  // The same in every workspace: one choice for all pages.
  const other = await createWorkspace(anna.id, "Folds 2");
  assert.deepEqual((await bootstrap(anna, other)).discoveryFolds, { related: true, backlinks: true });

  await command(anna, { action: "profile.discoveryFold", panel: "related", collapsed: false });
  assert.deepEqual((await bootstrap(anna, wid)).discoveryFolds, { related: false, backlinks: true }, "the other panel keeps its choice");

  for (const bad of [
    { panel: "mentions", collapsed: true },
    { panel: "related", collapsed: "yes" },
    { panel: "related", collapsed: null },
    { panel: "related" },
    { collapsed: true },
  ])
    await rejects(() => command(anna, { action: "profile.discoveryFold", ...bad }));
  assert.deepEqual((await bootstrap(anna, wid)).discoveryFolds, { related: false, backlinks: true }, "a rejected value changes nothing");

  await command(anna, { action: "profile.discoveryFold", panel: "backlinks", collapsed: false });
  assert.equal(await stored(anna), null, "both open again: nothing stored");
});
