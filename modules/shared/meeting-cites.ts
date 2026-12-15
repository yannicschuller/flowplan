import { formatTimestamp } from "./format-timestamp";
import type { JsonValue } from "@/modules/shared/json-value";

// 1 → "①" … 50 → "㊿", beyond that "(51)". Only the fallback of chips
// stored with a number whose segment is gone.
export function circled(n: number) {
  if (!Number.isInteger(n) || n < 1) return "";
  if (n <= 20) return String.fromCodePoint(0x2460 + n - 1);
  if (n <= 35) return String.fromCodePoint(0x3251 + n - 21);
  if (n <= 50) return String.fromCodePoint(0x32b1 + n - 36);
  return `(${n})`;
}

// A chip's text: the start of its segment as the transcript shows it
// ("08:17", "1:02:05" from an hour on; the segment's own time, counted from
// the meeting's start).
export const citeTime = (seconds: number) => formatTimestamp(seconds);
// What a chip shows: its segment's time when the segment is known (`segment`
// – looked up by the chip's sid in its meeting), else the time stored on the
// chip, else (older chips without a time) its number.
export function citeLabel(attrs: { n?: unknown; start?: unknown }, segment?: { start: number } | null) {
  if (segment && Number.isFinite(segment.start)) return citeTime(segment.start);
  const stored = attrs.start === null || attrs.start === undefined || attrs.start === "" ? NaN : Number(attrs.start);
  if (Number.isFinite(stored) && stored >= 0) return citeTime(stored);
  return circled(Number(attrs.n));
}

// "Quelle 08:17: Das Budget ist …" – the chip's name for screen readers.
export function citeAria(label: string, text: string | null | undefined, source: string) {
  const passage = (text || "").replace(/\s+/g, " ").trim();
  const start = passage.length > 80 ? `${passage.slice(0, 80).trimEnd()}…` : passage;
  return start ? `${source} ${label}: ${start}` : `${source} ${label}`;
}
// The segments of a meeting block by id (a ProseMirror node or anything
// with `descendants`): what its chips point at.
export type CitedSegment = { start: number; text: string };
type Walkable = { descendants: (f: (node: { type: { name: string }; attrs: Record<string, JsonValue | undefined>; textContent: string }) => boolean | void) => void };
export function meetingSegmentIndex(meeting: Walkable) {
  const index = new Map<string, CitedSegment>();
  meeting.descendants((node) => {
    if (node.type.name === "meetingSummary" || node.type.name === "meetingAgenda") return false;
    if (node.type.name !== "meetingSegment") return;
    const sid = String(node.attrs.sid || "");
    if (sid && !index.has(sid)) index.set(sid, { start: Number(node.attrs.start) || 0, text: node.textContent });
    return false;
  });
  return index;
}
// For exporters that walk the document: `within` the meeting block being
// written, `label` gives a chip the time of its segment.
export function citeScope() {
  let index: Map<string, CitedSegment> | null = null;
  return {
    within<T>(meeting: Walkable, write: () => T): T {
      const outer = index;
      index = meetingSegmentIndex(meeting);
      try {
        return write();
      } finally {
        index = outer;
      }
    },
    label: (attrs: { sid?: unknown; n?: unknown; start?: unknown }) => citeLabel(attrs, index?.get(String(attrs.sid || ""))),
  };
}
// Draws the chips of exported or read-only HTML: within each meeting block,
// every chip shows its segment's time and is named for screen readers
// (older chips with a number included). Again on the same DOM changes
// nothing.
export function labelMeetingCites(root: ParentNode, source: string) {
  for (const chip of root.querySelectorAll<HTMLElement>("sup[data-meeting-cite]")) {
    const sid = chip.getAttribute("data-meeting-cite") || "";
    const block = chip.closest("[data-meeting]");
    const segment = sid && block ? [...block.querySelectorAll<HTMLElement>('[data-meeting-part="transcript"] [data-segment]')].find((el) => el.getAttribute("data-segment") === sid) : undefined;
    const label = citeLabel(
      { n: chip.getAttribute("data-n"), start: chip.getAttribute("data-cite-start") },
      segment ? { start: Number(segment.getAttribute("data-start")) || 0 } : null,
    );
    if (!label) continue;
    if (chip.textContent !== label) chip.textContent = label;
    chip.setAttribute("aria-label", citeAria(label, segment?.textContent, source));
  }
}
