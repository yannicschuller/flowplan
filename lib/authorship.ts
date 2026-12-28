// "Wer hat was geschrieben": every character of a Yjs document carries the
// id of the editor session (Yjs client) that typed it. The server notes which
// person each client belongs to when it stores their changes
// (lib/document-authors.ts); here the text is split into runs per client and
// mapped onto ProseMirror positions. Text from sessions the server never
// recorded (before this was tracked, imports, restored versions) has no
// author: it is shown as "früher". Client-safe; changes nothing in the
// document.
import * as Y from "yjs";
import type { Node as PMNode } from "@tiptap/pm/model";

export type AuthorRun = { from: number; to: number; client: number };
export type AuthorRange = { from: number; to: number; userId: string | null };
type Mapping = Map<Y.AbstractType<unknown>, PMNode | PMNode[]>;
type ItemLike = {
  deleted: boolean;
  countable: boolean;
  length: number;
  id: { client: number };
  right: ItemLike | null;
};

// Runs of text per client, in document order (adjacent runs of the same
// client merged). Elements are found through the binding's mapping; a part
// that cannot be matched is skipped rather than guessed.
export function authorRuns(fragment: Y.XmlFragment, doc: PMNode, mapping: Mapping): AuthorRun[] {
  const positions = new Map<PMNode, number>();
  doc.descendants((node, pos) => {
    if (!node.isText) positions.set(node, pos);
  });
  const runs: AuthorRun[] = [];
  const push = (from: number, to: number, client: number) => {
    const last = runs[runs.length - 1];
    if (last && last.client === client && last.to === from) last.to = to;
    else runs.push({ from, to, client });
  };
  const walk = (parent: Y.XmlFragment | Y.XmlElement, contentStart: number, depth: number) => {
    if (depth > 200) return;
    let pos = contentStart;
    for (const child of parent.toArray()) {
      if (child instanceof Y.XmlText) {
        let item = (child as unknown as { _start: ItemLike | null })._start,
          offset = 0;
        while (item) {
          if (!item.deleted && item.countable) {
            push(pos + offset, pos + offset + item.length, item.id.client);
            offset += item.length;
          }
          item = item.right;
        }
        pos += offset;
      } else if (child instanceof Y.XmlElement) {
        const node = mapping.get(child as Y.AbstractType<unknown>);
        const at = node && !Array.isArray(node) ? positions.get(node) : undefined;
        if (node === undefined || Array.isArray(node) || at === undefined) continue;
        if (!node.isLeaf) walk(child, at + 1, depth + 1);
        pos = at + node.nodeSize;
      }
    }
  };
  walk(fragment, 0, 0);
  return runs;
}

// Runs as ranges per person; unknown clients are null ("früher"). The
// editor's own, not yet stored session counts as `self`.
export function attributeRuns(
  runs: AuthorRun[],
  clients: Record<string, string>,
  self?: { client: number; userId: string },
): AuthorRange[] {
  const ranges: AuthorRange[] = [];
  for (const run of runs) {
    const userId = clients[run.client] ?? (self && run.client === self.client ? self.userId : null);
    const last = ranges[ranges.length - 1];
    if (last && last.userId === userId && last.to === run.from) last.to = run.to;
    else ranges.push({ from: run.from, to: run.to, userId });
  }
  return ranges;
}

// Characters per person (null: "früher"), most first.
export function authorShares(ranges: AuthorRange[]) {
  const totals = new Map<string | null, number>();
  for (const r of ranges) totals.set(r.userId, (totals.get(r.userId) || 0) + (r.to - r.from));
  return [...totals].sort((a, b) => b[1] - a[1]);
}

// The colours of the authors view (#1915): hues far enough apart to tell the
// people of a page from each other, in both themes. Everybody has a preferred
// one; whoever would come too close to somebody else on the page gets the one
// furthest from those taken. Goes by the ids alone, so every device shows the
// same. From the ninth person on the hues return, lighter and darker.
const HUES = [0, 30, 55, 125, 175, 212, 262, 318];
const LIGHTNESS = [55, 30, 78];
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const preferredHue = (userId: string) => {
  let hash = 2166136261;
  for (let i = 0; i < userId.length; i++) hash = Math.imul(hash ^ userId.charCodeAt(i), 16777619);
  return HUES[(hash >>> 0) % HUES.length];
};
export type AuthorColors = Map<string, { hue: number; lightness: number }>;
export function authorColors(people: Iterable<string | null>): AuthorColors {
  const colors: AuthorColors = new Map();
  let taken: number[] = [];
  for (const id of [...new Set(people)].filter((p) => p !== null).sort()) {
    if (taken.length === HUES.length) taken = [];
    const gap = (hue: number) => Math.min(360, ...taken.map((t) => hueGap(hue, t)));
    const own = preferredHue(id);
    const hue = gap(own) >= 60 ? own : HUES.reduce((best, h) => (gap(h) > gap(best) ? h : best));
    taken.push(hue);
    colors.set(id, { hue, lightness: LIGHTNESS[Math.floor(colors.size / HUES.length) % LIGHTNESS.length] });
  }
  return colors;
}
export function authorColor(colors: AuthorColors, userId: string, alpha = 0.3) {
  const { hue, lightness } = colors.get(userId) ?? { hue: preferredHue(userId), lightness: LIGHTNESS[0] };
  return `hsl(${hue} 80% ${lightness}% / ${alpha})`;
}

// The clients whose clock moved between two state vectors: the sessions
// whose changes an update brought.
export function changedClients(before: Uint8Array, after: Uint8Array) {
  const a = Y.decodeStateVector(before),
    b = Y.decodeStateVector(after);
  return [...b].filter(([client, clock]) => clock > (a.get(client) || 0)).map(([client]) => client);
}
