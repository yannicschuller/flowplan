"use client";
// An upload button: a real button that opens the file picker. A hidden file
// input inside a <label class="button"> cannot be reached with the keyboard
// (tests/file-button.test.ts forbids it). The input stays in the page:
// `inputLabel` names it for the tests, which fill it by that name.
import { useRef, type ReactNode } from "react";

export function FileButton({
  children,
  className = "button",
  accept,
  multiple,
  disabled,
  inputLabel,
  onFiles,
}: {
  children: ReactNode;
  className?: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  inputLabel?: string;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        hidden
        aria-label={inputLabel}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          // The same file can be chosen again.
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
