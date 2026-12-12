import { readFormData } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { requireBodySize } from "@/modules/files/upload-safety";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { guestUpload, MAX_GUEST_UPLOAD } from "@/modules/publishing/shared-uploads";
import { withShareRequest } from "@/modules/publishing/share-access";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

// Upload through an editing share link (multipart: pageId, file).
export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    await checkOrigin(req);
    requireBodySize(req, MAX_GUEST_UPLOAD + 100000, "Gäste können Dateien bis 10 MB hochladen.");
    const { token } = await params,
      form = await readFormData(req),
      file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Datei fehlt.");
    const pageId = z.string().uuid().parse(form.get("pageId"));
    return Response.json(await withShareRequest(req, () => guestUpload(token, pageId, file)), {
      headers,
    });
  } catch (e) {
    const status =
      e instanceof HttpError ? e.status : e instanceof z.ZodError ? 400 : serverError(e);
    return Response.json(
      {
        error:
          e instanceof HttpError
            ? e.message
            : "Upload konnte nicht verarbeitet werden.",
      },
      { status, headers },
    );
  }
}
