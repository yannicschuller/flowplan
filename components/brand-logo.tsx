"use client";
// The logo a page shows (#1127, lib/branding.ts): the instance's or the
// host profile's own logo when one is uploaded, else Flowplan's mark
// (components/brand-mark.tsx). The root layout hands the branding of the
// request's host to every client component (BrandProvider); the app passes
// a workspace's own logo directly.
import { createContext, useContext, type ReactNode } from "react";
import { BrandMark, type BrandMarkAnimation } from "./brand-mark";

export type ClientBrand = {
  // The name shown with the logo ("" = none).
  name: string;
  logo: string | null;
  appName: string;
};
const DEFAULT_BRAND: ClientBrand = { name: "", logo: null, appName: "Flowplan" };
const BrandContext = createContext<ClientBrand>(DEFAULT_BRAND);

export function BrandProvider({ brand, children }: { brand: ClientBrand; children: ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}
export const useBrand = () => useContext(BrandContext);

// `logo`: a picture of its own (a workspace's) over the host's.
export function BrandLogo({ size = 32, animation, logo, alt = "" }: { size?: number; animation?: BrandMarkAnimation; logo?: string | null; alt?: string }) {
  const brand = useBrand();
  const src = logo || brand.logo;
  // eslint-disable-next-line @next/next/no-img-element
  if (src) return <img className="brand-logo" src={src} alt={alt} height={size} data-size={size > 48 ? "large" : "small"} />;
  return <BrandMark size={size} animation={animation} />;
}
