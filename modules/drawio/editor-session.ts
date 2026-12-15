import { resolveDrawioConfig, type DrawioConfig } from "../document-model/drawio";

let instance: DrawioConfig | null = null;
// The shipped copy (#454) is served by this origin: its path is completed here.
export const setDrawioEditor = (config: DrawioConfig | null | undefined) => {
  instance = resolveDrawioConfig(config, typeof location !== "undefined" ? location.origin : "");
};
export const drawioEditor = () => instance;

// A page just created from a template that opens its diagram right away
// (modules/templates/template-catalog.ts, openDiagram): the editor opens draw.io for the
// page's empty diagram once the page shows (modules/screens/ui/editor.tsx).
const openOnCreate = new Set<string>();
export const queueDrawioOpen = (pageId: string) => { openOnCreate.add(pageId); };
export const drawioOpenQueued = (pageId: string) => openOnCreate.has(pageId);
export const takeDrawioOpen = (pageId: string) => openOnCreate.delete(pageId);
