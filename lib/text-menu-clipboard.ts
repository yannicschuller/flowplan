// Cut, copy and paste in the text menu's right-click row (components/
// text-menu.tsx). Cut and copy run the browser's own command while the
// editor has the focus and the selection, so ProseMirror's copy handler puts
// the same rich content (marks, blocks) on the clipboard as the keys do. Paste
// in the desktop app asks the app to run its paste command (flowplan-desktop
// `FlowplanDesktop.edit`, the real clipboard with HTML and images); in a
// browser it reads the clipboard (navigator.clipboard, which asks for
// permission where the browser does) and hands it to the editor's own paste
// handling, so pasting from the menu does what Ctrl/⌘ V does.
import type { EditorView } from "@tiptap/pm/view";

export type ClipboardCommand = "cut" | "copy";
// What the desktop app offers (newer than 1.5.0): true when the command ran.
export type DesktopEdit = { cut?: () => Promise<boolean>; copy?: () => Promise<boolean>; paste?: () => Promise<boolean> };
type ClipboardReader = { read?: () => Promise<ClipboardItems>; readText?: () => Promise<string> };

// Cut or copy: the browser's command first (synchronous, inside the click,
// where every browser allows it), the desktop app's as a second way.
export async function cutOrCopy(
  command: ClipboardCommand,
  exec: (command: ClipboardCommand) => boolean,
  desktop?: DesktopEdit,
): Promise<boolean> {
  let done = false;
  try {
    done = exec(command);
  } catch {
    done = false;
  }
  if (done) return true;
  const run = desktop?.[command];
  if (typeof run !== "function") return false;
  try {
    return (await run()) === true;
  } catch {
    return false;
  }
}

// Where "Einfügen" gets the clipboard from – null: nowhere (an insecure
// page, an old browser); the menu then shows it disabled with the keys.
export function pasteSource(desktop: DesktopEdit | undefined, clipboard: ClipboardReader | undefined): "desktop" | "clipboard" | null {
  if (typeof desktop?.paste === "function") return "desktop";
  if (typeof clipboard?.read === "function" || typeof clipboard?.readText === "function") return "clipboard";
  return null;
}

export type ClipboardContent = { html: string; text: string; files: File[] };

// The clipboard's HTML, text and images (the first of each kind of text);
// only text where the browser cannot read more.
export async function readClipboard(clipboard: ClipboardReader): Promise<ClipboardContent> {
  if (typeof clipboard.read !== "function") return { html: "", text: (await clipboard.readText?.()) ?? "", files: [] };
  let html = "";
  let text = "";
  const files: File[] = [];
  for (const item of await clipboard.read()) {
    for (const type of item.types) {
      if (type === "text/html" && !html) html = await (await item.getType(type)).text();
      else if (type === "text/plain" && !text) text = await (await item.getType(type)).text();
      else if (/^image\/(png|jpeg|gif|webp)$/.test(type)) {
        const blob = await item.getType(type);
        files.push(new File([blob], `image.${type.slice(6).replace("jpeg", "jpg")}`, { type }));
      }
    }
  }
  return { html, text, files };
}

export const emptyContent = (content: ClipboardContent) => !content.html && !content.text && !content.files.length;

// A paste event as from the keys. Firefox gives an event a script makes an
// empty clipboard instead of `data` (the browser's own paste has everything):
// it gets `data` by hand. Null stays null for the caller to see.
export function pasteEvent(data: DataTransfer): ClipboardEvent {
  const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
  if (event.clipboardData && event.clipboardData !== data) Object.defineProperty(event, "clipboardData", { value: data });
  return event;
}

// Into the editor as a paste event with the content – the editor's paste
// handling (and its plugins: images, links, Markdown) takes it as from the
// keys. Where a browser's ClipboardEvent carries no data (Safari), the
// editor's paste logic for the HTML or the text.
export function pasteContent(view: Pick<EditorView, "dom" | "pasteHTML" | "pasteText">, content: ClipboardContent): boolean {
  if (emptyContent(content)) return false;
  let data: DataTransfer | null = null;
  try {
    data = new DataTransfer();
    if (content.html) data.setData("text/html", content.html);
    if (content.text) data.setData("text/plain", content.text);
    for (const file of content.files) data.items.add(file);
  } catch {
    data = null;
  }
  if (data) {
    const event = pasteEvent(data);
    if (event.clipboardData) {
      view.dom.dispatchEvent(event);
      return true;
    }
  }
  if (content.html) return view.pasteHTML(content.html);
  if (content.text) return view.pasteText(content.text);
  return false;
}
