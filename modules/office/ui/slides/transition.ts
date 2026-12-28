// How a slide comes onto the screen: read from and written to a pptx, so
// PowerPoint plays the same. One this editor does not know stays in the file
// as it is and is shown as a fade.
import { type XNode, attr, find, isNode, make, nodes, num } from "./xml";

const WAYS = ["l", "r", "u", "d"] as const;
export type Way = (typeof WAYS)[number];
const isWay = (d: string): d is Way => WAYS.some((way) => way === d);
// "none" says that somebody took it away; without a transition nothing is
// said, and the file keeps what it has. `d`: where the movement goes (as in
// the file, "l" is to the left). `ms`: how long, where the file says so.
export type Transition = { k: "none" | "fade" | "push" | "wipe" | "other"; d?: Way; ms?: number };
export const TRANSITIONS = ["none", "fade", "push", "wipe"] as const;
export const transitionOf = (k: (typeof TRANSITIONS)[number]): Transition => (k === "push" || k === "wipe" ? { k, d: "l" } : { k });
export const sameTransition = (a: Transition | undefined, b: Transition | undefined) => (a?.k ?? "none") === (b?.k ?? "none") && (a?.k !== "other") && (a?.d ?? "l") === (b?.d ?? "l") && a?.ms === b?.ms;
const TIMES = new Map([["slow", 750], ["med", 500], ["fast", 300]]);
// What is played: null for nothing.
export function played(tr: Transition | undefined): { k: "fade" | "push" | "wipe"; d: Way; ms: number } | null {
  if (!tr || tr.k === "none") return null;
  return { k: tr.k === "other" ? "fade" : tr.k, d: tr.d ?? "l", ms: Math.min(3000, Math.max(150, tr.ms ?? (tr.k === "fade" || tr.k === "other" ? 500 : 600))) };
}

const holds = (node: XNode) => node.name === "p:transition" || (node.name === "mc:AlternateContent" && nodes(node).some((branch) => find(branch, "p:transition")));
// Newer programs write theirs first, and one for the others beside it.
function transitionNode(root: XNode): XNode | undefined {
  const node = nodes(root).find(holds);
  if (!node || node.name === "p:transition") return node;
  return nodes(node).map((branch) => find(branch, "p:transition")).find(Boolean);
}
const effectOf = (node: XNode) => nodes(node).find((k) => k.name !== "p:sndAc" && k.name !== "p:extLst");

export function readTransition(root: XNode): Transition | undefined {
  const node = transitionNode(root),
    effect = node && effectOf(node);
  if (!effect) return undefined;
  const speed = attr(node, "spd"),
    ms = num(node, "p14:dur") ?? (speed ? TIMES.get(speed) : undefined),
    time = ms === undefined ? {} : { ms };
  if (effect.name === "p:fade" && !attr(effect, "thruBlk")) return { k: "fade", ...time };
  const d = attr(effect, "dir") ?? "l";
  if ((effect.name === "p:push" || effect.name === "p:wipe") && isWay(d)) return { k: effect.name === "p:push" ? "push" : "wipe", d, ...time };
  return { k: "other", ...time };
}

// In the place of the one that was there; what else it says (going on by
// itself after a time, a sound) stays.
export function writeTransition(root: XNode, tr: Transition) {
  if (tr.k === "other") return;
  const was = transitionNode(root);
  const next = make("p:transition", { spd: tr.k === "none" ? undefined : "med", advClick: attr(was, "advClick"), advTm: attr(was, "advTm") });
  if (tr.k !== "none") next.kids.push(make(`p:${tr.k}`, tr.k === "fade" ? {} : { dir: tr.d ?? "l" }));
  const sound = find(was, "p:sndAc");
  if (sound) next.kids.push(sound);
  root.kids = root.kids.filter((k) => !isNode(k) || !holds(k));
  if (next.kids.length || next.attrs.length) root.kids.push(next);
}
