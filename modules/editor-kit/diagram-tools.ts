// Toolbar for rendered diagrams: expand (the viewer of images and
// diagrams, #1046), download as SVG or PNG. Plain DOM so it works in editor
// node views and read-only documents.
import { requestExpand } from "@/modules/ui/expand-items";
import { tr } from "@/modules/i18n/locale-tag";

function download(href: string, name: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}
export function diagramToolButton(label: string, text: string, onClick: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "diagram-tool";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.textContent = text;
  b.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  // Keep editor node views from treating the key as "edit diagram".
  b.addEventListener("keydown", (event) => event.stopPropagation());
  return b;
}
// Draws the SVG on a canvas at twice its size for a sharp PNG.
export async function diagramPng(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const scale = 2,
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
// `exportUrl`: the picture for downloads when the one shown differs (a
// Mermaid diagram drawn dark in dark mode is downloaded light, #241).
export function diagramToolbar(url: string, exportUrl: () => Promise<string> = () => Promise.resolve(url)) {
  const tools = document.createElement("div");
  tools.className = "diagram-tools";
  tools.setAttribute("role", "toolbar");
  tools.setAttribute("aria-label", tr("Diagramm", "Diagram"));
  const expand = diagramToolButton(tr("Diagramm vergrößern", "Expand diagram"), "⤢", () => requestExpand({ from: expand }));
  tools.append(
    expand,
    diagramToolButton(tr("Als SVG herunterladen", "Download SVG"), "SVG", async () => { await exportUrl().then((svg) => download(svg, "diagramm.svg")); }),
    diagramToolButton(tr("Als PNG herunterladen", "Download PNG"), "PNG", async () => { await exportUrl().then(diagramPng).then((png) => download(png, "diagramm.png")); }),
  );
  return tools;
}
