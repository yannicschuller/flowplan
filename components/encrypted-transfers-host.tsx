"use client";
// The place of components/encrypted-transfers.tsx in the app's shell: its
// code, and the encryption's, load with the first transfer (#1662), not with
// every page.
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { SECRET_TRANSFER_EVENT } from "@/lib/folder-client";

const EncryptedTransfers = dynamic(() => import("./encrypted-transfers").then((m) => m.EncryptedTransfers), { ssr: false });

export function EncryptedTransfersHost() {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const start = () => setStarted(true);
    window.addEventListener(SECRET_TRANSFER_EVENT, start);
    return () => window.removeEventListener(SECRET_TRANSFER_EVENT, start);
  }, []);
  return started ? <EncryptedTransfers /> : null;
}
