// A file of Flowplan as a viewer or block names it: /api/files/<id>, or a
// file of a shared page (/api/share/<token>/files/<id>). The PDF viewer
// (modules/pdf/ui/pdf-viewer.tsx) and the file viewers (modules/viewers/ui/)
// open only these. Which names and files are PDFs (isPdfName, isPdfFile):
// the viewers, notebooks, the ink store and the file hashes ask here.
export const fileLink = /^\/api\/(files\/[\w-]+|share\/[\w-]+\/files\/[\w-]+|nextcloud\/[0-9a-f]{32}|share\/[\w-]+\/nextcloud\/[0-9a-f]{32})$/;

// A link or file name that points at a PDF in Flowplan.
export const isPdfName = (name: string) => /\.pdf$/i.test(name.trim());
// A stored file that is a PDF (by its type or its name).
export const isPdfFile = (file: { name: string; mime: string }) => file.mime === "application/pdf" || /\.pdf$/i.test(file.name || "");
