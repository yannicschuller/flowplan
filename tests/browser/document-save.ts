// The editor's own save of a document carries only its Yjs update, no HTML:
// text inserted in one go stands in it as it is. It names its tab (`client`);
// what is sent before an export, a copy or a deletion does not, and goes out
// beside a save that still waits.
type Save = { action?: string; client?: string; update?: string } | null;

export const savesText = (data: Save, text: string) => data?.action === "document.sync" && !!data.client && Buffer.from(data.update || "", "base64").includes(text);
