// A table in scripts/modules/table-owners.json leaves platform only if no
// other module runs SQL on it but modules of a higher layer: otherwise
// converting that module to the query builder would need an upward or a
// peer import of the owner's schema. Raw by policy, and not counted:
// migrations, data steps, the drivers, the generated schema, and literals
// that are no SQL (comments, table-name lists). scripts/modules/table-users.mjs
// has the rule and the scanner.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { isSqlOn, literals, RAW, tableUsers } from "../scripts/modules/table-users.mjs";


test("no module runs SQL on a table another module owns, unless it sits in a higher layer", () => {
  const blocking = z.array(z.looseObject({ table: z.string(), owner: z.string(), ownerLayer: z.string(), file: z.string(), line: z.number(), module: z.string(), layer: z.string(), blocking: z.boolean(), reason: z.string() })).parse(tableUsers())
    .filter((u) => u.blocking)
    .map((u) => `${u.file}:${u.line}: ${u.table} is owned by ${u.owner} (${u.ownerLayer}); ${u.module} (${u.layer}) runs SQL on it: ${u.reason}`);
  assert.deepEqual(
    blocking,
    [],
    `Take these tables out of scripts/modules/table-owners.json, run node scripts/db-drizzle-schema.mjs and import them from @/modules/platform/db-schema/:\n  ${blocking.join("\n  ")}`,
  );
});

test("every raw-by-policy path exists", () => {
  for (const path of Object.keys(RAW)) assert.ok(existsSync(path), path);
});

test("literals: strings and templates count, comments and regular expressions do not", () => {
  const src = [
    `// SELECT * FROM card_states`,
    `/* DELETE FROM card_states */`,
    `const a = "SELECT due FROM card_states WHERE user_id=?";`,
    "const b = `UPDATE ${t} SET x=1 FROM card_states WHERE ${w}`;",
    "const c = `outer ${`SELECT 1 FROM card_states`} end`;",
    `const r = /FROM card_states/;`,
  ].join("\n");
  const sql = literals(src)
    .map((l: { text: string }) => l.text)
    .filter((t: string) => isSqlOn(t, "card_states"));
  assert.deepEqual(sql, ["SELECT due FROM card_states WHERE user_id=?", "UPDATE   SET x=1 FROM card_states WHERE  ", "SELECT 1 FROM card_states"]);
});

test("isSqlOn: a name without a statement keyword or a longer name is not SQL on the table", () => {
  assert.equal(isSqlOn("card_states", "card_states"), false);
  assert.equal(isSqlOn("card_states.user_id", "card_states"), false);
  assert.equal(isSqlOn("SELECT 1 FROM card_states_105", "card_states"), false);
  assert.equal(isSqlOn("SELECT 1 FROM public.card_states", "card_states"), true);
  assert.equal(isSqlOn(`select 1 from "card_states"`, "card_states"), true);
  assert.equal(isSqlOn("SELECT 1 FROM CARD_STATES", "card_states"), true);
});
