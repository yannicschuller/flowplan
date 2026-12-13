// PostgreSQL uses a partial index in a generic plan only when the query
// states the index's WHERE as written: the fixed predicate of
// video_clips_pending goes into calls' queries as an SQL literal, not as a
// parameter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-indexes-"));
const { orm } = await import("../modules/platform/orm");
const { videoClipsTable } = await import("../modules/platform/db-schema/video-clips");
const { pendingClips } = await import("../modules/calls/calls-indexes");

test("the predicate of the partial index is a literal", () => {
  const pending = orm.select({ id: videoClipsTable.file_id }).from(videoClipsTable).where(pendingClips()).toSQL();
  assert.match(pending.sql, /"video_clips"\."transcript" = 'pending'/);
  assert.deepEqual(pending.params, []);
});

test("calls' queries do not bind that predicate", () => {
  for (const file of readdirSync("modules/calls").filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join("modules/calls", file), "utf8");
    assert.doesNotMatch(source, /eq\(videoClipsTable\.transcript, "pending"\)/, file);
  }
});
