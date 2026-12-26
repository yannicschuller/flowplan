import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model } from "@ironcalc/wasm";
import { Session, type SessionInfo } from "@/components/office/sheet/session";
import { areaOf, relativeFormula, shiftFormula, type Op, type Shift } from "@/components/office/sheet/ops";

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const engine = { fromBytes: (bytes: Uint8Array, language: string) => Model.fromBytes(bytes, language) };
const EMPTY: SessionInfo = { ids: ["s1"], dims: {}, trace: [], order: { past: [], behind: {} } };
function start() {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  for (let r = 1; r <= 12; r++) for (let c = 1; c <= 5; c++) model.setUserInput(0, r, c, c === 5 ? `=SUM(A${r}:D${r})` : String(r * 10 + c));
  model.setUserInput(0, 13, 5, "=SUM(E1:E12)");
  return { bytes: model.toBytes(), info: { ...EMPTY, dims: { s1: [13, 5] as [number, number] } } };
}
// A server that puts everything in one order, and people on slow lines.
class Net {
  log: { from: string; data: Uint8Array }[] = [];
  up: { from: string; data: Uint8Array }[] = [];
  people: { s: Session; at: number }[] = [];
  constructor(readonly first = start()) {}
  join(name: string, language = "en", from?: { bytes: Uint8Array; info: SessionInfo; seq: number }) {
    const source = from ?? { ...this.first, seq: 0 };
    const s = new Session(engine, source.bytes, source.info, language, source.seq, name, (data) => this.up.push({ from: name, data }));
    const person = { s, at: source.seq };
    this.people.push(person);
    return s;
  }
  order() {
    const next = this.up.shift();
    if (next) this.log.push(next);
  }
  hear(person: { s: Session; at: number }) {
    const next = this.log[person.at];
    if (next) person.s.receive(++person.at, next.from === person.s.me, next.data);
  }
  all() {
    while (this.up.length) this.order();
    for (const person of this.people) while (person.at < this.log.length) this.hear(person);
  }
}
const text = (s: Session) => {
  const m = s.live.model,
    out: string[] = [];
  m.setLanguage("en");
  if (m.getLocale() !== "en") m.setLocale("en");
  s.live.sheets().forEach((sheet, i) => {
    out.push(`${sheet.id} ${sheet.name}`);
    for (let r = 1; r <= 40; r++) for (let c = 1; c <= 12; c++) out.push(`${m.getCellContent(i, r, c)}|${m.getFormattedCellValue(i, r, c)}|${m.getCellStyle(i, r, c).style.font.b ?? ""}`);
  });
  return out.join("\n");
};
const at = (s: Session, r: number, c: number, sheet = 0) => s.live.model.getCellContent(sheet, r, c);
const type = (r: number, c: number, t: string, l = "en"): Op => ({ k: "in", s: "s1", r, c, t, l });
const row = (k: Shift["k"], n: number, count = 1): Op => ({ k, s: "s1", at: n, n: count, name: "Sheet1" });

test("references follow inserted and deleted rows, strings and other sheets do not", () => {
  const by = (k: Shift["k"], n: number, count = 1) => row(k, n, count) as Shift;
  assert.equal(shiftFormula('=SUM(A1:A5)+$B$3&"A3"+Other!A3+LOG10(3)', "Sheet1", by("ir", 3, 2)), '=SUM(A1:A7)+$B$5&"A3"+Other!A3+LOG10(3)');
  assert.equal(shiftFormula("=A3+'Sheet1'!A4", "Else", by("dr", 4)), "=A3+'Sheet1'!#REF!");
  assert.equal(shiftFormula("=SUM(A3:A9)", "Sheet1", by("dr", 2, 3)), "=SUM(A2:A6)");
  assert.equal(shiftFormula("=SUM(B:D)*AB1", "Sheet1", by("dc", 3)), "=SUM(B:C)*AA1");
  assert.equal(shiftFormula("=Sheet1!A1+'Sheet1'!B2", "x", { k: "name", s: "s1", from: "Sheet1", to: "My plan" }), "='My plan'!A1+'My plan'!B2");
  assert.equal(relativeFormula("=A1+$A$1+B$2:C3", 2, 1), "=B3+$A$1+C$2:D5");
  assert.deepEqual(areaOf("$B$2:a1"), [1, 1, 2, 2]);
  assert.equal(areaOf("Q9999999"), null);
});

test("what is on its way moves with rows somebody else inserts or deletes", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([row("ir", 2, 2)]);
  b.change([type(5, 1, "=SUM(A1:A4)")]);
  b.change([type(1, 7, "stays")]);
  net.all();
  assert.equal(at(b, 7, 1), "=SUM(A1:A6)");
  assert.equal(at(b, 1, 7), "stays");
  assert.equal(text(a), text(b));
  // Deleted under it: the change goes with the row.
  a.change([row("dr", 7)]);
  b.change([type(7, 2, "gone"), type(8, 2, "kept")]);
  net.all();
  assert.equal(at(a, 7, 2), "kept");
  assert.equal(text(a), text(b));
  // Both insert at the same place, and what was typed there afterwards.
  a.change([row("ir", 3)]);
  a.change([type(3, 1, "from a")]);
  b.change([row("ir", 3)]);
  b.change([type(3, 1, "from b")]);
  net.all();
  assert.deepEqual([at(b, 3, 1), at(b, 4, 1)], ["from a", "from b"]);
  assert.equal(text(a), text(b));
  // Rows inserted into those somebody deletes stay.
  a.change([row("ir", 9), type(9, 1, "in between")]);
  b.change([row("dr", 7, 5)]);
  net.all();
  assert.equal(at(b, 7, 1), "in between");
  assert.equal(text(a), text(b));
});

test("each writes in their own language", () => {
  const net = new Net(),
    de = net.join("de", "de"),
    en = net.join("en");
  de.change([type(1, 8, "=SUMME(A1;1,5)", "de"), type(2, 8, "2,5", "de")]);
  en.change([type(3, 8, "=IF(A1>1,2.5,0)")]);
  net.all();
  assert.equal(at(en, 1, 8), "=SUM(A1,1.5)");
  assert.equal(at(en, 2, 8), "2.5");
  assert.equal(at(de, 3, 8), "=WENN(A1>1;2,5;0)");
});

test("undo takes back the own changes only", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([type(4, 2, "mine")]);
  a.change([{ k: "style", s: "s1", a: [1, 1, 1048576, 1], p: "font.b", v: "true" }]);
  net.all();
  b.change([row("ir", 1), type(1, 1, "title")]);
  net.all();
  a.undo();
  a.undo();
  net.all();
  assert.equal(at(b, 5, 2), "42");
  assert.equal(at(b, 1, 1), "title");
  assert.ok(!b.live.model.getCellStyle(0, 5, 1).style.font.b);
  a.redo();
  net.all();
  assert.equal(at(b, 5, 2), "mine");
  // Somebody else has written there since: that stays.
  b.change([type(5, 2, "theirs")]);
  net.all();
  a.undo();
  net.all();
  assert.equal(at(a, 5, 2), "theirs");
  assert.equal(text(a), text(b));
  // Deleted rows come back with the formulas that lost them.
  const before = text(a);
  a.change([row("dr", 13, 2)]);
  assert.notEqual(text(a), before);
  a.undo();
  net.all();
  assert.equal(text(a), before);
  assert.equal(text(b), before);
});

test("whoever joins later starts from the state and ends with the same", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([row("ir", 3)]);
  net.order();
  // b does not know the row yet when c takes over the state.
  b.change([type(6, 1, "late")]);
  net.hear(net.people[0]);
  const { bytes, info } = a.capture();
  const c = net.join("c", "de", { bytes, info: JSON.parse(JSON.stringify(info)), seq: 1 });
  net.all();
  assert.equal(at(c, 7, 1), "late");
  assert.equal(text(a), text(b));
  assert.equal(text(a), text(c));
});

test("three people at once always end with the same workbook", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let changes = 0;
  for (let round = 0; round < 25; round++) {
    const net = new Net();
    ["a", "b", "c"].forEach((name) => net.join(name));
    for (let i = 0; i < 90; i++) {
      const person = net.people[random(3)],
        dice = random(100);
      if (dice < 40) {
        const r = 1 + random(16),
          c = 1 + random(7),
          what = random(16),
          sheets = person.s.live.info.ids,
          s = sheets[random(sheets.length)],
          name = person.s.live.name(s);
        const shift = (k: Shift["k"], n: number): Op => ({ k, s, at: n, n: 1 + random(3), name });
        changes++;
        if (what < 5) person.s.change([{ ...type(r, c, String(random(999))), s } as Op]);
        else if (what < 7) person.s.change([{ ...type(r, c, `=SUM(A${1 + random(9)}:B${9 + random(5)})+Sheet1!C${1 + random(9)}`), s } as Op]);
        else if (what === 7) person.s.change([shift("ir", r)]);
        else if (what === 8) person.s.change([shift("dr", r)]);
        else if (what === 9) person.s.change([shift(random(2) ? "ic" : "dc", c)]);
        else if (what === 10) person.s.change([{ k: "style", s, a: [r, c, r + 3, c + 1], p: "font.b", v: "true" }]);
        else if (what === 11) person.s.change([{ k: "clear", s, a: [r, c, r + 1, c + 2], what: "all" }]);
        else if (what === 12 && sheets.length < 4) person.s.change([{ k: "add", s: `${person.s.me}${i}`, name: "New" }]);
        else if (what === 13) person.s.change([shift("ir", r), { ...type(r, 1, "in the new row"), s } as Op]);
        else if (random(2)) person.s.undo();
        else person.s.redo();
      } else if (dice < 65) net.order();
      else net.hear(person);
    }
    net.all();
    const [first, ...others] = net.people.map((p) => text(p.s));
    for (const other of others) assert.equal(other, first, `round ${round}`);
    net.people.forEach((p) => p.s.free());
  }
  assert.ok(changes > 700);
});
