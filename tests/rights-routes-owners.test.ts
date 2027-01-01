// The lists of the API for a second owner of the workspace: managing it
// never opens a private space of somebody else
// (docs/content/docs/en/workspaces-and-permissions.md, "How permissions work
// together"). An owner of the workspace reads every record and property of an
// open database, so here the ids of the private things tell what is known.
import "./rights/routes-content";
import { test } from "node:test";
import assert from "node:assert/strict";
import { coOwner } from "./rights/access-common";
import { undone } from "./rights/matrix";
import { indexed, requestOf, send, type ListCase } from "./rights/routes-common";
import { appRoutes } from "./rights/routes-apps";
import { listRoutes } from "./rights/routes-lists";
import { singleRoutes } from "./rights/routes-single";
import { editor, hidden, open, workspace } from "./rights/world";

// Owners manage every space, tag and template of the workspace, by name.
const MANAGED = ["space", "tag", "template"];
// A template carries what it was made from, also a link to another page.
const CARRIED: Record<string, string[]> = { "GET backup": ["doc"] };

for (const [key, cases] of Object.entries({ ...listRoutes, ...singleRoutes, ...appRoutes }))
  for (const item of [cases].flat().filter((c): c is ListCase => "list" in c && !c.ownerSeesNothingPrivate))
    test([key, item.name].filter(Boolean).join(", "), async () => {
      await indexed();
      const { sent, status, text } = await undone(async () => {
        await coOwner();
        await item.before?.(open, editor);
        const sent = await requestOf(key, item, open, editor);
        return { sent, ...(await send(editor, key.split(" ")[0], sent)) };
      });
      assert.ok(status < 500, text.slice(0, 400));
      const asked = JSON.stringify([sent.query, sent.body]);
      const known = Object.entries(hidden).filter(([, value]) => /^[0-9a-f-]{36}$/.test(value) && text.includes(value) && !asked.includes(value));
      assert.deepEqual(known.map(([name]) => name).filter((name) => ![...MANAGED, ...(CARRIED[key] ?? [])].includes(name)), []);
    });

// A template of a private space is only for its creator and who may open that
// space; owning the workspace opens neither.
test("GET templates/[template]/export, a template of a private space", async () => {
  const ask = async () => await send(editor, "GET", { path: `templates/${hidden.template}/export`, query: `workspace=${workspace}` });
  assert.equal((await undone(ask)).status, 403);
  assert.equal((await undone(async () => (await coOwner(), await ask()))).status, 403);
});
