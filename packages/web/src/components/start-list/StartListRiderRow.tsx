import type { RiderStatusCode, StartListEntryOfficial } from "@tcs/shared";
import { useRef, useState } from "react";
import type { SwipeAction } from "../../lib/startListPermissions.js";

const SWIPE_THRESHOLD_PX = 72;

export type StartListRiderRowProps = {
  row: StartListEntryOfficial;
  position: number;
  editable: boolean;
  swipe: { right?: SwipeAction; left?: SwipeAction };
  onSwipeAction: (action: SwipeAction) => void;
  onClearScratch?: () => void;
  readOnlyStatus?: RiderStatusCode | null;
  dragHandleProps?: {
    draggable: boolean;
    onDragStart: () => void;
    onDragEnd: () => void;
    onKeyDown: (event: React.KeyboardEvent) => void;
    tabIndex: number;
    "aria-label": string;
  };
  dropTargetProps?: {
    onDragOver: (event: React.DragEvent) => void;
    onDrop: (event: React.DragEvent) => void;
  };
};

function actionLabel(action: SwipeAction): string {
  return action === "dns" ? "DNS" : "WD";
}

export function StartListRiderRow({
  row,
  position,
  editable,
  swipe,
  onSwipeAction,
  onClearScratch,
  readOnlyStatus,
  dragHandleProps,
  dropTargetProps,
}: StartListRiderRowProps) {
  const [offset, setOffset] = useState(0);
  const [revealed, setRevealed] = useState<SwipeAction | null>(null);
  const startX = useRef(0);
  const dragging = useRef(false);
  const label = `#${row.entry.raceNumber} ${row.entry.firstName} ${row.entry.lastName}`;
  const scratch = row.status === "DNS" || row.status === "WD";

  const resetSwipe = () => {
    setOffset(0);
    setRevealed(null);
    dragging.current = false;
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!editable || scratch || readOnlyStatus) {
      return;
    }
    if ((event.target as HTMLElement).closest(".start-list-drag-handle")) {
      return;
    }
    startX.current = event.clientX;
    dragging.current = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!dragging.current) {
      return;
    }
    const delta = event.clientX - startX.current;
    let next = delta;
    if (delta > 0 && !swipe.right) {
      next = 0;
    }
    if (delta < 0 && !swipe.left) {
      next = 0;
    }
    setOffset(next);
    if (next >= SWIPE_THRESHOLD_PX && swipe.right) {
      setRevealed("dns");
    } else if (next <= -SWIPE_THRESHOLD_PX && swipe.left) {
      setRevealed("wd");
    } else {
      setRevealed(null);
    }
  };

  const onPointerUp = () => {
    if (!dragging.current) {
      return;
    }
    if (revealed) {
      onSwipeAction(revealed);
    }
    resetSwipe();
  };

  return (
    <li
      className={`start-list-row${scratch ? " start-list-row--scratch" : ""}`}
      data-entry-id={row.entryId}
      onDragOver={dropTargetProps?.onDragOver}
      onDrop={dropTargetProps?.onDrop}
    >
      <div className="start-list-row__reveal start-list-row__reveal--left">
        {swipe.left ? actionLabel(swipe.left) : null}
      </div>
      <div className="start-list-row__reveal start-list-row__reveal--right">
        {swipe.right ? actionLabel(swipe.right) : null}
      </div>
      <div
        className="start-list-row__surface"
        style={{ transform: offset ? `translateX(${offset}px)` : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={resetSwipe}
      >
        {dragHandleProps ? (
          <button
            type="button"
            className="start-list-drag-handle"
            draggable={dragHandleProps.draggable}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              dragHandleProps.onDragStart();
            }}
            onDragEnd={dragHandleProps.onDragEnd}
            onKeyDown={dragHandleProps.onKeyDown}
            tabIndex={dragHandleProps.tabIndex}
            aria-label={dragHandleProps["aria-label"]}
          >
            ⋮⋮
          </button>
        ) : (
          <span className="start-list-drag-placeholder" aria-hidden />
        )}
        <span className="start-list-row__pos">{position}</span>
        <span className="start-list-row__name">{label}</span>
        {readOnlyStatus ? <span className="start-list-row__badge">{readOnlyStatus}</span> : null}
        {scratch ? (
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={onClearScratch}
          >
            Clear {row.status}
          </button>
        ) : null}
        {editable && !scratch && !readOnlyStatus ? (
          <span className="start-list-row__desktop-actions">
            {swipe.right ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => onSwipeAction("dns")}
              >
                DNS
              </button>
            ) : null}
            {swipe.left ? (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => onSwipeAction("wd")}
              >
                WD
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}
