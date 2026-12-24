// "Versionen …" and "Neue Version hochladen …" (#1659): every menu and viewer
// asks here; the host, mounted once in the workspace
// (modules/file-versions/ui/file-versions.tsx), shows the file picker and the
// dialogs.
export type VersionedFile = { id: string; name: string; mime?: string };
export const FILE_VERSIONS_EVENT = "flowplan:file-versions";
export type FileVersionsRequest = { file: VersionedFile; upload: boolean };
const ask = (detail: FileVersionsRequest) => window.dispatchEvent(new CustomEvent<FileVersionsRequest>(FILE_VERSIONS_EVENT, { detail }));
export const openFileVersions = (file: VersionedFile) => ask({ file, upload: false });
// Call it from a click: the browser opens its file picker only then.
export const uploadFileVersion = (file: VersionedFile) => ask({ file, upload: true });
