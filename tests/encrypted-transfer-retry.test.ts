// Moving files between a readable and an encrypted folder: Retry goes on
// where a job stopped (modules/encrypted-folders/resumable.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resumable } from "../modules/encrypted-folders/resumable";

test("a purge that failed is tried again; the original is neither copied nor trashed twice", async () => {
  const calls: string[] = [];
  const run = resumable([
    async (name: string) => {
      calls.push(`copy ${name}`);
    },
    async () => {
      // As the server: a file in the trash cannot be trashed.
      if (calls.includes("trash")) throw new Error("Nicht gefunden");
      calls.push("trash");
    },
    async () => {
      calls.push("purge");
      if (calls.filter((call) => call === "purge").length === 1) throw new Error("Kurz nicht erreichbar");
    },
  ]);
  await assert.rejects(run("a.txt"), /Kurz nicht erreichbar/);
  await run("a.txt");
  assert.deepEqual(calls, ["copy a.txt", "trash", "purge", "purge"]);
});

test("a copy that failed starts again with the copy", async () => {
  const calls: string[] = [];
  const run = resumable([
    async () => {
      calls.push("copy");
      if (calls.length === 1) throw new Error("Abgebrochen");
    },
    async () => {
      calls.push("trash");
    },
  ]);
  await assert.rejects(run(), /Abgebrochen/);
  await run();
  assert.deepEqual(calls, ["copy", "copy", "trash"]);
});
