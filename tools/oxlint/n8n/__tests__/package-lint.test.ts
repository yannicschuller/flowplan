import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"

import { formatProblem, lintPackage } from "../package-lint.ts"

const snapshot = resolve("tools/oxlint/n8n/__tests__/fixtures/package-lint.expected.txt")
const updating = process.env.UPDATE_N8N_FIXTURES === "1"

const packages = new Map<string, { manifest: string; files?: Record<string, string> }>([
  ["empty", { manifest: "{}" }],
  ["not-an-object", { manifest: "[]" }],
  [
    "starter-defaults",
    {
      manifest: JSON.stringify(
        {
          name: "n8n-nodes-<...>",
          version: "0.1",
          description: "",
          license: "ISC",
          keywords: ["n8n"],
          author: { name: "", email: "" },
          homepage: "not a url",
          repository: { url: "https://github.com/<...>/n8n-nodes-<...>.git" },
          files: [],
          aiNodeSdkVersion: 1,
          n8nNodesApiVersion: 1,
          n8n: { n8nNodesApiVersion: "one", nodes: [], credentials: "dist/credentials", aiNodeSdkVersion: 0 },
        },
        null,
        2,
      ),
    },
  ],
  [
    "unsafe",
    {
      manifest: JSON.stringify(
        {
          name: "my-nodes",
          version: "1.0.0",
          description: "Does {{ things }}",
          license: "MIT",
          keywords: ["n8n-community-node-package"],
          author: { name: "Someone" },
          homepage: "https://example.org",
          files: ["dist"],
          scripts: { postinstall: "node x.js", prepare: "tsc" },
          overrides: { lodash: "4" },
          resolutions: { lodash: "4" },
          dependencies: { axios: "^1" },
          peerDependencies: { "n8n-workflow": "^1", react: "*", "@n8n/ai-node-sdk": "*" },
          apiToken: "a1b2c3d4e5f6a7b8c9d0e1f2",
          n8n: { n8nNodesApiVersion: 1, nodes: ["dist/nodes/A/A.node.js", "nodes/B/B.node.js", 3] },
        },
        null,
        2,
      ),
      files: {
        "nodes/A/A.node.ts": "",
        "nodes/A/v2/A.node.ts": "",
        "nodes/C/C.node.ts": "",
        "nodes/C/C.node.ts.bak": "",
        "nodes/C/C.node.json": JSON.stringify({ categories: ["Marketing", "Games", 4] }),
        "nodes/D/D.node.json": JSON.stringify({ categories: [] }),
        "credentials/test.ts": "",
      },
    },
  ],
  ["no-n8n", { manifest: JSON.stringify({ name: "@me/n8n-nodes-x", author: "Me <me@example.org>", peerDependencies: { "n8n-workflow": "*" } }) }],
  ["empty-n8n", { manifest: JSON.stringify({ name: "n8n-nodes-x", n8n: {} }) }],
])

const ported = [
  "author-email-still-default", "author-missing", "author-name-missing", "author-name-still-default", "description-missing",
  "description-still-default", "keywords-missing", "keywords-without-official-tag", "license-missing", "license-not-default",
  "n8n-api-version-missing", "n8n-api-version-not-number", "n8n-missing", "n8n-nodes-empty", "n8n-nodes-missing",
  "name-missing", "name-still-default", "repository-url-still-default", "version-missing",
].map((rule) => `n8n-nodes-base/community-package-json-${rule}`)

const community = [
  "ai-node-package-json", "n8n-object-validation", "no-dead-files", "no-forbidden-lifecycle-scripts", "no-hardcoded-secrets",
  "no-overrides-field", "no-runtime-dependencies", "no-template-placeholders", "node-registration-complete", "package-name-convention",
  "require-files-array", "require-homepage", "require-version", "valid-author", "valid-description", "valid-node-categories",
  "valid-peer-dependencies",
]

await test("package-lint reports every package.json rule, with the recorded messages", () => {
  const work = mkdtempSync(join(tmpdir(), "n8n-package-lint-"))
  try {
    const lines: string[] = []
    const fired = new Set<string>()
    for (const [name, { manifest, files = {} }] of packages) {
      const root = join(work, name)
      mkdirSync(root)
      writeFileSync(join(root, "package.json"), manifest)
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, file)), { recursive: true })
        writeFileSync(join(root, file), text)
      }
      for (const problem of lintPackage(root)) {
        fired.add(problem.rule)
        lines.push(formatProblem(problem, work))
      }
    }
    const actual = `${lines.join("\n")}\n`
    if (updating) writeFileSync(snapshot, actual)
    assert.equal(actual, readFileSync(snapshot, "utf8"))
    assert.deepEqual([...fired].sort(), [...ported, ...community, "package-json"].sort())
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})

await test("package-lint accepts integrations/n8n", () => {
  assert.deepEqual(lintPackage(resolve("integrations/n8n")), [])
})
