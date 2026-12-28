"use client";
// Whole folders on their way up (#1660): the workspace's list of them, the
// browser's folder picker for "Ordner hochladen …", and per folder the
// summary and progress (components/folder-tree-upload.tsx, loaded with the
// first one).
import { useCallback, useRef, useState, type InputHTMLAttributes } from "react";
import { loadView } from "./view-fallback";
import dynamic from "next/dynamic";
import type { TreeSource } from "@/lib/folder-client";
import type { TreeTarget } from "@/lib/tree-upload";

const FolderTreeUpload = dynamic(() => loadView(() => import("./folder-tree-upload")), { ssr: false });
// `name`: of the folder, page or space it goes into.
export type TreePlace = TreeTarget & { name: string };

// An attribute React's types do not know.
export const FOLDER_PICKER = { webkitdirectory: "" } as InputHTMLAttributes<HTMLInputElement>;

// `onPicked`: takes the chosen folder over (true), for encrypted spaces.
export function useFolderTreeUploads({ onFolders, onPicked }: { onFolders: (place: TreePlace) => void; onPicked?: (place: TreePlace, picked: File[]) => boolean }) {
  const [jobs, setJobs] = useState<{ id: number; source: TreeSource; place: TreePlace }[]>([]);
  const serial = useRef(0);
  const add = useCallback((source: TreeSource, place: TreePlace) => {
    const id = ++serial.current;
    setJobs((now) => [...now, { id, source, place }]);
  }, []);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<TreePlace | null>(null);
  // Call it from a click.
  const pick = useCallback((place: TreePlace) => {
    target.current = place;
    if (input.current) input.current.value = "";
    input.current?.click();
  }, []);
  const panel = (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="folder-tree-input"
        {...FOLDER_PICKER}
        onChange={(e) => {
          const picked = [...(e.target.files ?? [])];
          if (target.current && picked.length && !onPicked?.(target.current, picked)) add({ picked }, target.current);
          e.target.value = "";
        }}
      />
      {jobs.map(({ id, source, place }) => (
        <FolderTreeUpload key={id} source={source} place={place} onFolders={() => onFolders(place)} onDone={() => setJobs((now) => now.filter((job) => job.id !== id))} />
      ))}
    </>
  );
  return { add, pick, panel };
}
