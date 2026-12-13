// PostgreSQL uses a partial index in a generic plan only when the query
// states the index's WHERE as written: the fixed predicates of
// card_states_due / card_states_user_due and study_prefs_reminders go into
// study's queries as SQL literals, not as parameters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-study-indexes-"));
const { orm } = await import("../modules/platform/orm");
const { cardStatesTable } = await import("../modules/study/db-schema/card-states");
const { studyPrefsTable } = await import("../modules/study/db-schema/study-prefs");
const { activeCardStates, reminderPrefs } = await import("../modules/study/study-indexes");

test("the predicates of the partial indexes are literals", () => {
  const due = orm.select({ id: cardStatesTable.page_id }).from(cardStatesTable).where(activeCardStates()).toSQL();
  assert.match(due.sql, /"card_states"\."suspended" = 0 and "card_states"\."orphaned_at" is null/);
  assert.deepEqual(due.params, []);
  const reminders = orm.select({ id: studyPrefsTable.user_id }).from(studyPrefsTable).where(reminderPrefs()).toSQL();
  assert.match(reminders.sql, /"study_prefs"\."page_id" = '' and "study_prefs"\."remind_at" is not null/);
  assert.deepEqual(reminders.params, []);
});

test("study's queries do not bind those predicates", () => {
  for (const file of readdirSync("modules/study").filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join("modules/study", file), "utf8");
    assert.doesNotMatch(source, /eq\(cardStatesTable\.suspended, 0\)/, file);
    assert.doesNotMatch(source, /isNotNull\(studyPrefsTable\.remind_at\)/, file);
  }
});
