"use client";
import { useEffect } from "react";
import type { OfficeEditorProps } from "./types";

export default function DocumentEditor({ ready }: OfficeEditorProps) {
  useEffect(ready, [ready]);
  return null;
}
