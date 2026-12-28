// The grid draws itself completely, cell by cell, whenever the selection
// moves, at every step of the mouse even twice. Here a drawing is only noted
// down, the last one before the next frame counts, and of it only what is
// different is drawn: usually nothing but the numbers of the rows.
type Step = [name: string, set: boolean, ...values: unknown[]];
type State = Record<string, unknown>;
type Drawing = { width: number; height: number; steps: Step[]; head: number; state: State; plain: boolean };

const HEAD_X = 30,
  HEAD_Y = 28.5;
// What answers, and so cannot wait.
const ASKS = new Set(["measureText", "getLineDash", "getTransform", "isPointInPath", "isPointInStroke", "createLinearGradient", "createRadialGradient", "createConicGradient", "createPattern", "getImageData", "createImageData", "getContextAttributes", "isContextLost"]);

export function notePen(host: HTMLElement) {
  const canvas = host.querySelector<HTMLCanvasElement>("canvas.ic-worksheet-sheet-canvas");
  if (!canvas || noted.has(canvas)) return;
  const pen = canvas.getContext("2d");
  if (!pen) return;
  noted.add(canvas);
  const real = pen as unknown as Record<string, unknown>;
  const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!,
    height = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "height")!;
  const size = { width: canvas.width, height: canvas.height };
  // Before the first stroke of a drawing: the scale.
  let scale: Step[] = [["scale", false, window.devicePixelRatio || 1, window.devicePixelRatio || 1]],
    state: State = {},
    kept: State[] = [],
    next: Drawing | null = null,
    shown: Drawing | null = null,
    asked = 0,
    font: unknown;

  const play = (steps: Step[], from = 0) => {
    for (let i = from; i < steps.length; i++) {
      const [name, set, ...values] = steps[i];
      if (set) real[name] = values[0];
      else (real[name] as (...args: unknown[]) => void).apply(pen, values);
    }
  };
  const draw = () => {
    cancelAnimationFrame(asked);
    asked = 0;
    const now = next;
    next = null;
    if (!now) return;
    const same = shown && fits(shown, now) ? different(shown, now) : 0;
    if (same === now.steps.length && same === shown?.steps.length) return;
    // Everything before the row numbers is as it was: they cover their
    // place, so they can be drawn over the old ones.
    const heads = !!shown && now.head >= 0 && now.head === shown.head && same >= now.head && now.plain && shown.plain;
    if (!shown || !fits(shown, now)) {
      width.set!.call(canvas, now.width);
      height.set!.call(canvas, now.height);
      play(scale);
    }
    font = undefined;
    pen.save();
    if (heads) Object.assign(real, now.state);
    play(now.steps, heads ? now.head : 0);
    pen.restore();
    shown = now;
  };
  const note = (step: Step) => {
    if (!next) {
      if (step[0] === "scale" && !step[1]) return void (scale = [step]);
      next = { ...size, steps: [], head: -1, state: {}, plain: true };
      state = {};
      kept = [];
      // Another size: before the page shows it, whatever made it.
      if (canvas.clientWidth && (width.get!.call(canvas) !== size.width || height.get!.call(canvas) !== size.height)) queueMicrotask(draw);
    }
    if (!asked) asked = requestAnimationFrame(draw);
    const [name, set, ...values] = step;
    if (set) state[name] = values[0];
    else if (name === "save") kept.push({ ...state });
    else if (name === "restore") state = kept.pop() ?? {};
    else if (name === "fillRect" && next.head < 0 && values[0] === 0 && values[1] === HEAD_Y && values[2] === HEAD_X) {
      next.head = next.steps.length;
      next.state = { ...state };
    } else if (name === "strokeRect" && next.head >= 0) next.plain = false;
    next.steps.push(step);
  };

  const noting = new Map<string, unknown>();
  const proxy = new Proxy(pen, {
    get(_, name: string) {
      const own = real[name];
      if (typeof own !== "function") return name in state ? state[name] : own;
      let method = noting.get(name);
      if (!method) {
        method = ASKS.has(name)
          ? (...values: unknown[]) => {
              // Texts are measured while the drawing is noted.
              if (name === "measureText" && state.font && font !== state.font) real.font = font = state.font;
              return (own as (...args: unknown[]) => unknown).apply(pen, values);
            }
          : (...values: unknown[]) => {
              // A new drawing, with what is set by then.
              if (name === "clearRect" && next) {
                next.steps = Object.entries(state).map(([key, value]) => [key, true, value]);
                next.head = -1;
                next.plain = true;
              }
              note([name, false, ...values]);
            };
        noting.set(name, method);
      }
      return method;
    },
    set(_, name: string, value: unknown) {
      if (!next || state[name] !== value) note([name, true, value]);
      return true;
    },
  });
  // Setting its size empties a canvas and is the beginning of a new drawing.
  const measure = (which: "width" | "height") => ({
    configurable: true,
    get: () => size[which],
    set(value: number) {
      size[which] = Math.floor(value);
      next = null;
    },
  });
  Object.defineProperties(canvas, { width: measure("width"), height: measure("height"), getContext: { configurable: true, value: () => proxy } });
}
const noted = new WeakSet<HTMLCanvasElement>();

const fits = (a: Drawing, b: Drawing) => a.width === b.width && a.height === b.height;
// The first step in which two drawings differ.
function different(a: Drawing, b: Drawing) {
  const n = Math.min(a.steps.length, b.steps.length);
  for (let i = 0; i < n; i++) {
    const one = a.steps[i],
      two = b.steps[i];
    if (one.length !== two.length) return i;
    for (let k = 0; k < two.length; k++) if (one[k] !== two[k] && !(Array.isArray(one[k]) && String(one[k]) === String(two[k]))) return i;
  }
  return n;
}
