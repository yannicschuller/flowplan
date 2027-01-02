// Rights matrix, the general handler's other reads: one thing by its id, a
// person's own things, and what administrators see
// (app/api/[...path]/handler.ts).
import { ADMIN, NOBODY, OWNER } from "./access-common";
import { EDITORS, EVERYONE, MEMBERS } from "./matrix";
import { workspace } from "./world";
import { PNG } from "./routes-content";
import { forAdmins, gate, mine, READERS, type RouteCase, type Routes } from "./routes-common";
const { one, run } = await import("../../lib/db");

const read = (query: RouteCase["query"], more: Partial<RouteCase> = {}): RouteCase => ({ as: READERS, query, ...more });
const generation = async (page: string) => (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", page))!.generation;
const NOT_THERE = "there is none; whoever asks hears the same";
const none = (query?: string, answers = 404) => gate(EVERYONE, answers, NOT_THERE, { query });
const NO_KEY = "the page is not in an encrypted space; the reader hears that, others that it is not theirs";
const AUDIT = { who: ADMIN, why: "the log of the instance names what was done" };
const icon = async () => await run("UPDATE workspaces SET icon=? WHERE id=?", `data:image/png;base64,${PNG.toString("base64")}`, workspace);

export const singleRoutes: Routes = {
  // One thing
  "GET space-cards": { as: MEMBERS, query: "space=[space]", noHidden: "the members of the workspace get no values of a space they do not see; its own case follows", noMixed: "one id" },
  "GET spaces/[space]/library": { as: MEMBERS, shows: "Shown document", noMixed: "one id" },
  "GET spaces/[space]/git-export": mine({ ownerSeesNothingPrivate: "switched off on this instance; says so" }),
  "GET offline/assets": mine({ ownerSeesNothingPrivate: "the files of the app" }),
  "GET pages/[deck]/study": [read(undefined, { shows: "Shown front" }), read("offline=1", { name: "offline", shows: "Shown front" })],
  "GET pages/[deck]/study/export": [read("format=csv", { shows: "Shown front" }), read("format=apkg", { name: "for Anki" })],
  "GET pages/[doc]/linked/[db]": gate(READERS, 409, "the document embeds no database"),
  "GET pages/[db]/rows/[row]/linked/[db]": gate(READERS, 409, "the record embeds no database"),
  "GET pages/[text]/blocks/[thread]": gate(READERS, 200, "no block has this id; the block itself stands in routes-pages.ts"),
  "GET vocabulary/[deck]/[card]": read(undefined, { shows: "Shown back" }),
  "GET vocabulary/[deck]/[lockedCard]": { name: "a card of the owner's own", as: OWNER, shows: "Shown deck" },
  "GET capture/records": { as: EDITORS, query: "target=[plan]&field=after&q=record" },
  "GET capture/sort": gate(NOBODY, 403, "nobody's inbox", { query: "page=[plan]" }),
  "GET dashboard-metric": [
    read("source=[plan]&aggregate=count"),
    // Of a property only the owner reads: no value for the others.
    { ...read("source=[plan]&aggregate=max&field=amount"), name: "of a property of the owner's", as: OWNER, refusal: { status: 400, why: "the property is not there for the others" } },
  ],
  "GET time-entries": [read("page=[plan]&row=[first]&field=hours"), { ...read("page=[plan]&row=[locked]&field=hours"), name: "of a record of the owner's", as: OWNER }],
  "GET record-values": [
    read("page=[plan]&row=[first]", { shows: "Shown first" }),
    { ...read("page=[plan]&row=[locked]"), name: "of a record of the owner's", as: OWNER },
  ],
  "GET time-report": read("page=[plan]&field=hours", { shows: "Shown first" }),
  "GET git-config": { as: EDITORS, query: "page=[plan]" },
  "GET git-links": [read("page=[plan]&row=[first]"), { ...read("page=[plan]&row=[locked]"), name: "of a record of the owner's", as: OWNER }],
  "GET sprint-charts": gate(EVERYONE, 400, "the database plans no sprints; their charts are tried by tests/sprints.test.ts", { query: "page=[plan]" }),
  "GET ticket-ref": read("page=[plan]&key=OPEN-1", { shows: "Shown first", noHidden: "the numbers of the private space start with another word; the next case" }),
  "GET ticket-thread": [read("page=[plan]&row=[first]"), { ...read("page=[plan]&row=[locked]"), name: "of a record of the owner's", as: OWNER }],
  "GET calendar-feed": mine({ query: "page=[plan]&view=days", ownerSeesNothingPrivate: "whether this person has a link of their own" }),
  "GET domains": read("page=[site]"),
  "GET documents/live": read(async (c) => `page=${c.text}&generation=${await generation(c.text)}&client=3f2b1c9e-5d47-4a7e-9c11-2f6a8b0d4e21`),
  "GET documents/check": read(async (c) => `page=${c.text}&generation=${await generation(c.text)}`),
  "GET marketplace/draft": { as: OWNER, query: "workspace=[workspace]&kind=document&id=[template]", shows: "Shown template" },
  "GET templates/[template]/export": read("workspace=[workspace]", { shows: "Shown" }),
  "GET collections/[doc]": none(),
  "GET import/source/job": none("id=[doc]", 410),
  "GET flowlets/versions": none("plugin=[doc]"),
  "GET flowlets/updates": { list: MEMBERS, query: "workspace=[workspace]", ownerSeesNothingPrivate: "block extensions belong to the whole workspace" },
  "GET flowlets/bindings": read("page=[doc]", { shows: "Shown database" }),
  "GET flowlets/pinned": gate(READERS, 404, "no block extension has this id", { query: "plugin=[doc]&page=[doc]&version=1.0.0" }),
  "GET flowlets/editor": none("plugin=[doc]"),
  "GET flowlets/context": none("plugin=[doc]&page=[doc]"),
  "GET flowlets/snapshots": read("page=[doc]"),
  "GET plugins/[doc]/query": none("page=[doc]&database=[db]"),
  "GET avatars/[user:owner]": none(),
  "GET workspace-icon/[workspace]": { as: MEMBERS, before: icon, noMixed: "one id", noHidden: "the icon belongs to the workspace" },
  "GET workspace-fonts/[file]": none(),
  "GET notebook-library/[file]": none(),
  "GET images/search": gate(EVERYONE, 400, "a search asks another server", { query: "q=x" }),
  "GET images/gifs": none("q=cat"),
  "GET embed": gate(EVERYONE, 400, "an address is loaded from another server", { query: "url=file:///etc/passwd" }),
  "GET e2ee/spaces/[space]": none(),
  "GET e2ee/spaces/[space]/archive": none(),
  "GET e2ee/pages/[doc]/folder": gate(READERS, 400, NO_KEY),
  "GET e2ee/pages/[doc]/thumbs": gate(READERS, 400, NO_KEY),
  "GET e2ee/pages/[doc]/log": gate(READERS, 400, NO_KEY),
  "GET emergency/[doc]/content": none(),
  "GET emergency/[doc]/keys": none(),
  "GET emergency/[doc]/pages/[doc]": none(),
  "GET emergency/[doc]/pages/[doc]/log": none(),
  "GET emergency/[doc]/export": none("space=[space]"),

  // One's own
  "GET tokens": mine(),
  "GET oauth/apps": mine(),
  "POST oauth/consent": gate(EVERYONE, 400, "consents for oneself; tried by tests/oauth.test.ts", { body: { approve: true } }),
  "GET webdav-passwords": { list: EVERYONE },
  "GET diagnostics": mine(),
  "GET app-usage": mine(),
  "GET sessions": mine(),
  "GET security": { list: EVERYONE },
  "GET time-entries/running": mine(),
  "GET public-sharing": mine(),
  "GET push": mine(),
  "GET e2ee/identity": mine(),
  "GET emergency": mine(),
  "GET deadman": mine(),

  // Settings → Instance
  "GET admin": [forAdmins({ mayName: AUDIT }), ...["base", "people"].map((view) => forAdmins({ name: view, query: `view=${view}` }))],
  "GET admin/audit.csv": forAdmins({ mayName: AUDIT }),
  "GET admin/activity": forAdmins(),
  "GET admin/storage": forAdmins(),
  "GET admin/export-pages": forAdmins(),
  "GET admin/flowlets": forAdmins(),
};
