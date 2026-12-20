// Scrolling while a block is dragged on a phone (#1315): the zones are
// measured against what shows (the visual viewport, without the tab bar and
// the keyboard), the speed per millisecond grows with the depth into a zone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_SCROLL_MAX, AUTO_SCROLL_MIN, AUTO_SCROLL_ZONE, autoScrollStep, autoScrollVelocity, visibleBand } from "../modules/documents/block-autoscroll";

test("the visible band: the scroller cut to the visual viewport and above the tab bar", () => {
  // The iOS app: the shell (and its scroller) keep the full height behind
  // the keyboard; the visual viewport ends at 400, the docked toolbar at 356.
  assert.deepEqual(visibleBand({ top: 50, bottom: 844 }, { top: 0, bottom: 400 }, [356]), { top: 50, bottom: 356 });
  // No keyboard: the tab bar covers the scroller's last 90 px.
  assert.deepEqual(visibleBand({ top: 50, bottom: 844 }, { top: 0, bottom: 844 }, [754]), { top: 50, bottom: 754 });
  // iOS moved the visible area down the page.
  assert.deepEqual(visibleBand({ top: 0, bottom: 844 }, { top: 120, bottom: 520 }), { top: 120, bottom: 520 });
  // Covers above the band are ignored, the band never collapses.
  assert.deepEqual(visibleBand({ top: 100, bottom: 500 }, null, [40]), { top: 100, bottom: 500 });
  assert.deepEqual(visibleBand({ top: 100, bottom: 500 }, { top: 600, bottom: 700 }), { top: 600, bottom: 601 });
});

test("calm in the middle, a creep at the zone's inner edge, fastest at the edge", () => {
  const band = { top: 50, bottom: 754 };
  assert.equal(autoScrollVelocity(400, band), 0);
  const inner = autoScrollVelocity(band.bottom - AUTO_SCROLL_ZONE + 1, band);
  assert.ok(inner > 0 && inner < AUTO_SCROLL_MIN + 0.01, `${inner}`);
  assert.equal(autoScrollVelocity(band.bottom, band), AUTO_SCROLL_MAX);
  assert.equal(autoScrollVelocity(band.bottom + 200, band), AUTO_SCROLL_MAX);
  assert.equal(autoScrollVelocity(band.top - 10, band), -AUTO_SCROLL_MAX);
  // Deeper is faster.
  assert.ok(autoScrollVelocity(band.bottom - 10, band) > autoScrollVelocity(band.bottom - 40, band));
  // A short band keeps a calm middle.
  assert.equal(autoScrollVelocity(150, { top: 100, bottom: 200 }), 0);
});

test("the same speed at 60 and 120 Hz; slow creeps add up across frames", () => {
  const at60 = autoScrollStep(1, 16.7);
  let carry = 0,
    total = 0;
  for (let i = 0; i < 2; i++) {
    const s = autoScrollStep(1, 8.35, carry);
    carry = s.carry;
    total += s.step;
  }
  assert.ok(Math.abs(at60.step + at60.carry - (total + carry)) < 1e-9);
  // 0.1 px/ms at 60 Hz is under 2 px a frame: it still moves.
  carry = 0;
  total = 0;
  for (let i = 0; i < 60; i++) {
    const s = autoScrollStep(0.1, 16.7, carry);
    carry = s.carry;
    total += s.step;
  }
  assert.equal(total, 100);
  // Upwards too; a long pause counts as 50 ms.
  assert.equal(autoScrollStep(-1, 30).step, -30);
  assert.equal(autoScrollStep(1, 5000).step, 50);
  assert.deepEqual(autoScrollStep(0, 16), { step: 0, carry: 0 });
});
