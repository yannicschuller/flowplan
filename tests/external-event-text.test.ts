import assert from "node:assert/strict";
import test from "node:test";
import { linkedText, plainDescription } from "../lib/external-event-text";
import { agendaDays } from "../lib/sidebar-month";

// What the read-only view of an iCal event shows (#1924): text, never HTML.
test("a description in HTML becomes lines of text, plain text stays as it is", () => {
  assert.equal(plainDescription("Noten <b>mitbringen</b><br>Raum&nbsp;3 &amp; 4<ul><li>Heft</li><li>Stift</li></ul>"), "Noten mitbringen\nRaum 3 & 4\n• Heft\n• Stift");
  assert.equal(plainDescription("a < b und c > d\n\nZeile 2 "), "a < b und c > d\n\nZeile 2");
  assert.equal(plainDescription("<p>x</p><script>alert(1)</script>"), "x\nalert(1)");
  // A tag put together by removing another one goes too.
  assert.equal(plainDescription("<p>x <scr<b>ipt>y</p>"), "x y");
  // Escaped twice stays text once.
  assert.equal(plainDescription("<p>&amp;lt;b&gt;</p>"), "&lt;b>");
});

test("links in it: only http and https, without the end of the sentence", () => {
  assert.deepEqual(linkedText("Siehe https://a.example/x?y=1. Oder javascript:alert(1)"), [
    { text: "Siehe " },
    { text: "https://a.example/x?y=1", href: "https://a.example/x?y=1" },
    { text: ". Oder javascript:alert(1)" },
  ]);
  assert.deepEqual(linkedText("nur Text"), [{ text: "nur Text" }]);
  assert.deepEqual(linkedText("https://"), [{ text: "https://" }]);
});

test("the sidebar's agenda keeps what an iCal event and a task need to open", () => {
  const event = { title: "Klavier", day: "2031-03-12", start: "2031-03-12T15:00:00Z", end: "2031-03-12T16:00:00Z", timed: true, calendar: "Proton", external: { calendar: "c", key: "k" } };
  const [day] = agendaDays({ days: ["2031-03-12"], events: [event], meetings: [], now: 0 });
  assert.deepEqual(day.entries[0].event, event);
});
