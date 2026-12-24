// The slots folders, file versions and uploads ask (modules/files/file-containers.ts,
// modules/folders/public-tree.ts, modules/platform/workflow-page-hooks.ts): with
// nothing registered they throw, instead of calling a public folder private or
// leaving a check out. Nothing here loads modules/api/api.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-folder-slots-"));
const { fileContainers, FILE_CONTAINERS_NOT_REGISTERED } = await import("../modules/files/file-containers");
const { registeredPublicTree, registerPublicTree, PUBLIC_TREE_NOT_REGISTERED } = await import("../modules/folders/public-tree");
const { pageCreatedEvent, WORKFLOW_PAGE_HOOK_NOT_REGISTERED } = await import("../modules/platform/workflow-page-hooks");

test("without a registration each slot throws and names the file to import", async () => {
  assert.throws(() => fileContainers(), { code: FILE_CONTAINERS_NOT_REGISTERED, message: /modules\/api\/file-containers-registration/ });
  assert.throws(() => registeredPublicTree(), { code: PUBLIC_TREE_NOT_REGISTERED, message: /modules\/api\/file-containers-registration/ });
  await assert.rejects(pageCreatedEvent("page", null), { code: WORKFLOW_PAGE_HOOK_NOT_REGISTERED, message: /modules\/workflows\/hooks/ });
});

test("the registered pages of a link are the ones asked", async () => {
  registerPublicTree(async () => ({ pages: [] }));
  assert.deepEqual(await registeredPublicTree()("token"), { pages: [] });
});
