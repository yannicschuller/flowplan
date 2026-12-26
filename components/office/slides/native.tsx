"use client";
// Charts, drawn by the library: a slide with nothing but the chart, in its
// size. Only the drawing – no part of the library's interface.
import { memo } from "react";
import { Root, SlideRail } from "@textcortex/slidewise";
import "@textcortex/slidewise/style.css";
import type { NativeEl } from "./model";

const EMPTY = { version: 1, title: "", slides: [{ id: "none", background: "transparent", elements: [] }] };
export default memo(function Native({ el }: { el: NativeEl }) {
  const chart = { ...(el.native as object), w: el.w, h: el.h };
  return (
    <div className="os-native" aria-hidden inert>
      <Root deck={EMPTY} readOnly>
        <SlideRail.Item slide={{ id: el.id, background: "transparent", elements: [chart] }}>
          <SlideRail.Thumbnail width={1920} />
        </SlideRail.Item>
      </Root>
    </div>
  );
});
