// The names the lint rule anti-slop/test-file-names rejects
// (tools/oxlint/anti-slop/rules/test-file-names.ts, `nameKind`; the same
// patterns, tests/port-list.test.ts checks they agree), for the port list: a
// new upstream file with such a name needs an entry in renames.json before
// the merge, or the merged tree fails `pnpm lint`.
const extension = String.raw`\.[cm]?[jt]sx?$`;
const misnamedTest = new RegExp(String.raw`\.(?:spec|specs|tests)${extension}`, "u");
const playwrightSpec = new RegExp(String.raw`\.spec${extension}`, "u");
const fixtureWord = new RegExp(String.raw`(?:^|[-_.])fixtures?${extension}`, "u");
const namedFixture = new RegExp(String.raw`.\.fixture${extension}`, "u");
const misnamedHelper = new RegExp(String.raw`\.(?:test-helpers?|test-util|testutils?|test-utilities|helpers?|mocks?|stubs?|harness)${extension}`, "u");
const testDirectory = /(?:^|\/)(?:__tests?__|tests?|testing)\//u;
const bareHelper = new RegExp(
  String.raw`(?:^|[-_])(?:test[-_]helpers?|test[-_]utils?|testutils?|test[-_]utilities|helpers?|mocks?|stubs?|harness)${extension}`,
  "u",
);

export const MESSAGES = {
  test: "Name unit tests <subject>.test.ts.",
  fixture: "Name test data <subject>.fixture.ts.",
  helper: "Name test helpers, harnesses and mocks <subject>.test-utils.ts.",
};

// "test" | "fixture" | "helper" | undefined, as the rule's nameKind.
export function nameKind(name, inTestDirectory) {
  if (misnamedTest.test(name)) return "test";
  if (fixtureWord.test(name) && !namedFixture.test(name)) return "fixture";
  if (!inTestDirectory) return undefined;
  return misnamedHelper.test(name) || bareHelper.test(name) ? "helper" : undefined;
}

// The rule's kind for a repository path, or undefined. A *.spec file that
// imports `test` from @playwright/test or from a relative module (a fixture
// that extends it) is a Playwright test, which the rule accepts; any other
// import (node:test with a relative helper) is not. A spec that takes only
// `expect` or types from @playwright/test and registers its tests through a
// helper keeps its name too, as Playwright runs *.spec files: the lint rule
// reports it until the fork's copy calls `test` itself. `text` is the file's
// content, when known.
export function misnamed(file, text) {
  const name = file.split("/").pop();
  const kind = nameKind(name, testDirectory.test(file));
  if (kind === "test" && playwrightSpec.test(name) && text != null && /\bimport\s+(?:test\b|\{[^}]*\btest\b(?!\s*as\b)[^}]*\})[^;]*?\bfrom\s*["'](?:@?playwright\/test|\.{1,2}\/[^"']+)["']/.test(text)) return undefined;
  if (kind === "test" && playwrightSpec.test(name) && text != null && /\bfrom\s*["']@?playwright\/test["']/.test(text) && !/["']node:test["']/.test(text)) return undefined;
  return kind;
}
