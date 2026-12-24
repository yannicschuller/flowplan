// "Collect files …" of a folder (#1661): asked for in the share dialog,
// opened by the folder's view (modules/folders/ui/folder-view.tsx).
export const COLLECT_EVENT = "flowplan:collect-files";
export const openCollect = (folderId: string) => window.dispatchEvent(new CustomEvent(COLLECT_EVENT, { detail: folderId }));
