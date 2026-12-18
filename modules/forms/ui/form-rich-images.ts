// Pictures in a formatted answer of a public form (#1269) stay in the
// browser until the answer is sent, like the form's files: the editor
// keeps each one here under an id and writes `local:<id>` into the answer
// (modules/database-model/form-rich-text.ts). Sending turns them into `upload:<n>` refs with
// the files as `image:<question>` parts of the multipart request.
import { cleanRichAnswer, richAnswerImages } from "@/modules/database-model/form-rich-text";
import { isCellText } from "@/modules/database-model/empty-value";
import type { Row } from "@/modules/shared/types";

const pictures = new Map<string, { file: File; url: string }>();

export function keepPicture(file: File) {
  const key = Math.random().toString(36).slice(2, 12);
  pictures.set(key, { file, url: URL.createObjectURL(file) });
  return key;
}
// What the editor shows for a ref: a kept picture or a stored file.
export function pictureSrc(ref: string): string | null {
  if (ref.startsWith("local:")) return pictures.get(ref.slice(6))?.url ?? null;
  return /^\/api\/files\/[0-9a-f-]{36}$/i.test(ref) ? ref : null;
}

// The answers with `upload:<n>` refs and the pictures to send per question.
// Pictures no longer kept (a reload) drop out.
export function takePictures(answers: Row["cells"]) {
  const out: Row["cells"] = {};
  const files: [string, File[]][] = [];
  for (const [key, value] of Object.entries(answers)) {
    if (!isCellText(value) || !richAnswerImages(value).some((ref) => ref.startsWith("local:"))) {
      out[key] = value;
      continue;
    }
    const list: File[] = [];
    out[key] = cleanRichAnswer(value, (ref) => {
      if (!ref.startsWith("local:")) return ref;
      const kept = pictures.get(ref.slice(6));
      if (!kept) return null;
      list.push(kept.file);
      return `upload:${list.length - 1}`;
    });
    if (list.length) files.push([key, list]);
  }
  return { answers: out, files };
}
