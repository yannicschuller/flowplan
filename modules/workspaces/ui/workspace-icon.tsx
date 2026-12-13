"use client";
import { tr } from "@/modules/i18n/locale-tag";
import { errorText } from "@/modules/platform/error-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { useRef, useState } from "react";
import { ImageSquare, Smiley, Trash } from "@phosphor-icons/react";
import { Modal, PageIcon } from "@/modules/ui/ui/ui";
import {
  MAX_WORKSPACE_IMAGE,
  workspaceImage,
  workspaceLetterIcon,
} from "@/modules/workspaces/workspace-icon";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
// Loads when the dialog opens (#788): neither the shell nor the database
// view carries the icon tabs.
const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });

export function WorkspaceIcon({
  name,
  icon,
  small = false,
}: {
  name: string;
  icon?: string | null;
  small?: boolean;
}) {
  const className = `workspace-letter${small ? " small" : ""}`;
  if (workspaceImage(icon))
    return (
      <span className={`${className} has-image`}>
        <img src={icon!} alt="" />
      </span>
    );
  if (!workspaceLetterIcon(icon))
    return (
      <span className={`${className} has-symbol`}>
        <PageIcon name={icon!} size={small ? 15 : 19} />
      </span>
    );
  return <span className={className}>{name.slice(0, 1).toUpperCase()}</span>;
}

// Scales an image to a square of 128 px (cropped to the centre); also for
// space symbols (modules/workspaces/ui/space-appearance.tsx).
export async function squareImage(file: File) {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(tr("Das Bild konnte nicht gelesen werden.", "The image could not be read."));
  });
  const size = 128,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas
    .getContext("2d")!
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      size,
      size,
    );
  bitmap.close();
  for (const quality of [0.9, 0.75, 0.6]) {
    const url = canvas.toDataURL("image/webp", quality);
    if (url.startsWith("data:image/webp") && url.length <= MAX_WORKSPACE_IMAGE)
      return url;
  }
  const png = canvas.toDataURL("image/png");
  if (png.length > MAX_WORKSPACE_IMAGE)
    throw new Error(tr("Das Bild ist zu groß.", "The image is too large."));
  return png;
}

export function WorkspaceIconPicker({
  name,
  icon,
  disabled,
  save,
}: {
  name: string;
  icon?: string | null;
  disabled: boolean;
  save: (icon: string) => Promise<void>;
}) {
  const t = useT();
  const [emoji, setEmoji] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const apply = async (value: string) => {
    setBusy(true);
    setError("");
    try {
      await save(value);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="workspace-icon-picker flex items-center gap-fixed-14">
      <span className="workspace-icon-preview">
        <WorkspaceIcon name={name} icon={icon} />
      </span>
      <div className="workspace-icon-actions display-grid gap-fixed-6">
        <div role="group" aria-label={t("Symbol des Arbeitsbereichs", "Workspace icon")}>
          <button
            type="button"
            className="button compact"
            disabled={disabled || busy}
            onClick={() => setEmoji(true)}
          >
            <Smiley size={16} /> {t("Emoji oder Symbol", "Emoji or icon")}
          </button>
          <button
            type="button"
            className="button compact"
            disabled={disabled || busy}
            onClick={() => file.current?.click()}
          >
            <ImageSquare size={16} /> {t("Bild hochladen", "Upload image")}
          </button>
          {!workspaceLetterIcon(icon) && (
            <button
              type="button"
              className="button compact"
              disabled={disabled || busy}
              onClick={() => apply("")}
            >
              <Trash size={16} /> {t("Entfernen", "Remove")}
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          hidden
          aria-label={t("Bild für den Arbeitsbereich", "Image for the workspace")}
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={async (e) => {
            const chosen = e.target.files?.[0];
            e.target.value = "";
            if (!chosen) return;
            try {
              await apply(await squareImage(chosen));
            } catch (err) {
              setError(errorText(err));
            }
          }}
        />
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <Modal sheet
        open={emoji}
        onClose={() => setEmoji(false)}
        title={t("Symbol für den Arbeitsbereich", "Icon for the workspace")}
      >
        <IconChoice
          current={workspaceImage(icon) || workspaceLetterIcon(icon) ? "" : icon!}
          onSelect={async (value) => {
            await apply(value);
            setEmoji(false);
          }}
        />
      </Modal>
    </div>
  );
}
