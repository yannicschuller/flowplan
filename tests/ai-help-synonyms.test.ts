import assert from "node:assert/strict";
import { test } from "node:test";
import { questionTerms } from "../modules/shared/chunks";
import { helpCandidates } from "../modules/ai/help";

test("help treats constructor as a search term alongside a known synonym", () => {
  const terms = questionTerms("constructor 2fa");
  assert.deepEqual(terms, ["constructor", "2fa"]);
  assert.ok(helpCandidates("en", terms).some((section) => section.slug === "sign-in"));
});
