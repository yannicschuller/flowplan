// KaTeX (modules/ui/math-render.ts, 75 KB gzip) is loaded when a formula shows,
// not with every document: until it is there a formula shows as its
// LaTeX source and is set as soon as KaTeX arrived.
type MathRender = typeof import("./math-render");
let loaded: MathRender | null = null;
let loading: Promise<MathRender> | null = null;

export function loadMath(): Promise<MathRender> {
  // A failure is logged here and tried again with the next formula.
  loading ??= import("./math-render").then(
    (m) => (loaded = m),
    (error) => {
      loading = null;
      console.warn(`Formulas: KaTeX did not load, they show as LaTeX: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    },
  );
  return loading;
}
// KaTeX if it is there already (synchronous callers).
export const mathLoaded = () => loaded;

// Sets a formula into an element (its `data-math` names the expression):
// right away with KaTeX loaded, otherwise once it is – unless the element
// shows another formula by then.
export function renderMathInto(element: Pick<HTMLElement, "dataset" | "textContent" | "innerHTML">, expression: string, inline: boolean) {
  if (loaded) {
    element.innerHTML = loaded.renderMath(expression, inline);
    return;
  }
  element.textContent = expression;
  async function renderWhenLoaded() {
    let math: MathRender;
    try {
      math = await loadMath();
    } catch {
      return;
    }
    if ((element.dataset.math ?? expression) === expression) element.innerHTML = math.renderMath(expression, inline);
  }
  renderWhenLoaded().catch(console.error);
}
