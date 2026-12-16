import { PageEdgeDrop } from "../split-edge";
import { SPLIT_MIN, splitLimits } from "@/modules/app-shell/split-layout";
import { FrameDrop, MIN_FRAME_HEIGHT, MIN_FRAME_WIDTH, TabBar, boxVars, pageOfPlace } from "../frame-tabs";
import { placeOf, tabOf } from "@/modules/app-shell/frame-tabs";
import { parseChatHash } from "@/modules/chat/chat-client";
import { SplitPane, SplitDivider, SplitUnsupported, ChatView } from "../lazy-views";
import { runWorkspaceAction } from "../background-tasks";
import type { ShellModel } from "../shell-model";
export function SplitFrames({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { addPageFlow, core, env, frames, navigation, pageOpening, pageView, prefs, services, shortcutActions, sidebarPlaces, view } = shell;
  const { addPage } = addPageFlow;
  const { boot, offlineQueue, refreshInBackground, splitReloads } = core;
  const { t } = env;
  const { pageDrag, setPageDrag, splitRow, tabs, wide } = frames;
  const { openSplit } = navigation;
  const { openPage } = pageOpening;
  const { splitShown } = pageView;
  const { allPagesWide, uiAi } = prefs;
  const { cachePolicy } = services;
  const { describeTab } = shortcutActions;
  const { chatCtx } = sidebarPlaces;
  const { activePages } = view;
  return (
    <>
      {splitShown &&
        tabs.layout &&
        tabs.shown
          .filter((i) => i > 0)
          .map((i) => {
            const frame = tabs.layout!.frames[i];
            const box = tabs.boxes.get(i);
            if (!frame || !box) return null;
            const place = placeOf(tabOf(frame));
            const pageId = pageOfPlace(place);
            const panelId = `frame-panel-${i}`;
            let reload = splitReloads.current.get(i);
            if (!reload) splitReloads.current.set(i, (reload = { current: null }));
            const main = tabs.boxes.get(0);
            const bar = (
              <TabBar
                tabs={tabs}
                frame={frame}
                index={i}
                frames={tabs.shown.length}
                focused={tabs.focused === i}
                wide={wide}
                describe={describeTab}
                panelId={panelId}
              />
            );
            // The chat (#951) shows in the split view as well.
            const sideChat = !pageId ? parseChatHash(place) : null;
            const content = sideChat ? (
              <section className="split-pane chat-pane" aria-label={t(`Geteilte Ansicht: ${describeTab(place).title}`, `Split view: ${describeTab(place).title}`)}>
                {bar}
                <div className="split-pane-scroll" id={panelId} role="tabpanel">
                  <ChatView key={place} ctx={{ ...chatCtx, navigate: (hash) => { tabs.openPlace(hash, "here", i); } }} place={sideChat} pane />
                </div>
              </section>
            ) : !pageId ? (
              // A screen of the app (start page, inbox, settings …) shows
              // in the main frame only.
              <SplitUnsupported
                tabBar={bar}
                title={describeTab(place).title}
                stacked={!!main && main.y + main.h <= box.y + 1e-6}
                panelId={panelId}
                onOpenMain={() => tabs.move(i, frame.active, 0, Number.MAX_SAFE_INTEGER)}
              />
            ) : (
              <SplitPane
                key={`${frame.active}:${pageId}`}
                pageId={pageId}
                panelId={panelId}
                tabBar={bar}
                userId={boot.user.id}
                userName={boot.user.name}
                demo={!!boot.user.demo}
                pages={activePages}
                members={boot.members}
                ai={uiAi}
                transcription={!!boot.instance?.transcription}
                onOpenMain={() => tabs.move(i, frame.active, 0, Number.MAX_SAFE_INTEGER)}
                onOpenPage={(id) => tabs.openPlace(`page=${id}`, "here", i) || runWorkspaceAction(openPage(id))}
                taxonomy={boot.taxonomy}
                spaces={boot.spaces}
                recordParents={boot.recordParents}
                allPagesWide={allPagesWide}
                onAddSubPage={(parentId, spaceId) => addPage("document", parentId, spaceId)}
                onChanged={refreshInBackground}
                reloadRef={reload}
                workspaceId={boot.workspace.id}
                cachePolicy={cachePolicy}
                offlineQueue={offlineQueue}
              />
            );
            // Keyed by the frame's active tab: the frame stays mounted
            // when the frames before it close (its index changes).
            return (
              <div key={frame.active} className={`split-frame flex-col min-w-[0] min-h-[0]${box.h < 0.999 ? " split-short" : ""}`} data-split-frame={i} style={boxVars(box)}>
                {content}
              </div>
            );
          })}
      {/* The dividers between frames: pointer and arrow keys, a
          double-click gives the frames of that row or column the same size. */}
      {splitShown &&
        tabs.dividers.map((d) => {
          const row = d.direction === "row";
          const pairBox = () => {
            const room = splitRow.current?.getBoundingClientRect();
            return room ? { left: room.left + room.width * d.pair.x, top: room.top + room.height * d.pair.y, width: room.width * d.pair.w, height: room.height * d.pair.h } : null;
          };
          // Each frame keeps its minimum size (measured when used: the
          // room is not known before the first render).
          const limits = () => {
            const room = splitRow.current?.getBoundingClientRect();
            const size = room ? (row ? room.width * d.pair.w : room.height * d.pair.h) : 0;
            return size ? splitLimits(size, row ? MIN_FRAME_WIDTH : MIN_FRAME_HEIGHT) : undefined;
          };
          const line = row ? { x: d.position, y: d.pair.y, w: 0, h: d.pair.h } : { x: d.pair.x, y: d.position, w: d.pair.w, h: 0 };
          return (
            <SplitDivider
              key={d.key}
              value={Math.round(d.share * 100)}
              onChange={(value) => tabs.resize(d.path, d.at, value / 100, (limits()?.min ?? SPLIT_MIN) / 100)}
              onReset={() => tabs.equalize(d.path)}
              container={pairBox}
              direction={row ? "side" : "stacked"}
              limits={limits}
              className="split-tree-divider"
              style={boxVars(line, -4)}
            />
          );
        })}
      {tabs.drag && wide && <FrameDrop tabs={tabs} />}
      {pageDrag && wide && (
        <PageEdgeDrop
          canStack={tabs.canStack}
          onDrop={(id, direction) => {
            setPageDrag(false);
            // At the window's edge (#993); with four frames, into the other frame as before.
            if (!tabs.openSplit(`page=${id}`, null, direction === "stacked" ? "bottom" : "right")) openSplit(id, 0);
          }}
        />
      )}
    </>
  );
}
