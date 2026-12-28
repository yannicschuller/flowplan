// next/dynamic for tests that draw components without Next (render-database):
// the part is loaded and drawn, also with `ssr: false`.
import { createElement, lazy, Suspense, type ComponentType } from "react";
type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };
export default function dynamic<P extends object>(load: () => Promise<Loaded<P>>) {
  const Part = lazy(async () => {
    const part = await load();
    return "default" in part ? part : { default: part };
  });
  return (props: P) => createElement(Suspense, { fallback: null }, createElement(Part, props));
}
