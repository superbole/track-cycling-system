import type { RiderStatusCode, StartListEntryOfficial } from "@tcs/shared";
import { useRef, useState, type KeyboardEvent } from "react";
import type { SwipeAction } from "../../lib/startListPermissions.js";

const SWIPE_COMMIT_PX = 72;
const SWIPE_LABEL_PX = 10;
const SWIPE_LOCK_PX = 12;

export type StartListRiderRowProps = {
  row: StartListEntryOfficial;
  position?: number;
  canReorder: boolean;
  canSwipe: boolean;
  statusPending: boolean;
  swipe: { right?: SwipeAction; left?: SwipeAction };
  onSwipeAction: (action: SwipeAction) => void;
  onClearScratch?: () => void;
  scratchStatusLabel?: RiderStatusCode;
  readOnlyStatus?: RiderStatusCode | null;
  reorderHandle?: {
    onGrab: () => void;
    onDrop: (entryId: string | null, after: boolean) => void;
    onRelease: () => void;
    onKeyDown: (event: KeyboardEvent) => void;
    tabIndex: number;
    "aria-label": string;
    dragging: boolean;
  };
  dropTargetProps?: {
    "data-drop-section"?: string;
    onDragOver?: (event: React.DragEvent) => void;
    onDrop?: (event: React.DragEvent) => void;
  };
};

function actionLabel(action: SwipeAction): string {
  return action === "dns" ? "DNS" : "Withdrawn";
}

export function StartListRiderRow({
  row,
  position,
  canReorder,
  canSwipe,
  statusPending,
  swipe,
  onSwipeAction,
  onClearScratch,
  scratchStatusLabel,
  readOnlyStatus,
  reorderHandle,
  dropTargetProps,
}: StartListRiderRowProps) {
  const [offset, setOffset] = useState(0);
  const startX = useRef(0);
  const startY = useRef(0);
  const swipeMode = useRef<"undecided" | "horizontal" | "vertical">("undecided");
  const swipeActive = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const label = `#${row.entry.raceNumber} ${row.entry.firstName} ${row.entry.lastName}`;
  const scratch = row.status === "DNS" || row.status === "WD";
  const showLeftReveal = offset < -SWIPE_LABEL_PX && swipe.left;
  const showRightReveal = offset > SWIPE_LABEL_PX && swipe.right;

  const resetSwipe = () => {
    setOffset(0);
    swipeMode.current = "undecided";
    swipeActive.current = false;
    pointerIdRef.current = null;
  };

  const onSurfacePointerDown = (event: React.PointerEvent) => {
    if (!canSwipe || scratch || readOnlyStatus || statusPending) {
      return;
    }
    if (
      (event.target as HTMLElement).closest(
        ".start-list-drag-handle, .start-list-row__desktop-actions button",
      )
    ) {
      return;
    }
    startX.current = event.clientX;
    startY.current = event.clientY;
    swipeMode.current = "undecided";
    swipeActive.current = true;
    pointerIdRef.current = event.pointerId;
  };

  const onSurfacePointerMove = (event: React.PointerEvent) => {
    if (!swipeActive.current || pointerIdRef.current !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX.current;
    const dy = event.clientY - startY.current;
    if (swipeMode.current === "undecided") {
      if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) {
        return;
      }
      if (Math.abs(dy) > Math.abs(dx)) {
        swipeMode.current = "vertical";
        swipeActive.current = false;
        return;
      }
      swipeMode.current = "horizontal";
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }
    if (swipeMode.current !== "horizontal") {
      return;
    }
    event.preventDefault();
    let next = dx;
    if (dx > 0 && !swipe.right) {
      next = 0;
    }
    if (dx < 0 && !swipe.left) {
      next = 0;
    }
    setOffset(next);
  };

  const onSurfacePointerUp = (event: React.PointerEvent) => {
    if (swipeMode.current !== "horizontal") {
      resetSwipe();
      return;
    }
    const committed =
      (offset >= SWIPE_COMMIT_PX && swipe.right) || (offset <= -SWIPE_COMMIT_PX && swipe.left);
    if (committed && !statusPending) {
      onSwipeAction(offset > 0 ? "dns" : "wd");
    }
    if (swipeMode.current === "horizontal") {
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
    }
    resetSwipe();
  };

  const onHandlePointerDown = (event: React.PointerEvent) => {
    if (!canReorder || !reorderHandle) {
      return;
    }
    event.preventDefault();
    reorderHandle.onGrab();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const onHandlePointerUp = (event: React.PointerEvent) => {
    if (!reorderHandle) {
      return;
    }
    const target =
      typeof document.elementFromPoint === "function"
        ? document.elementFromPoint(event.clientX, event.clientY)
        : null;
    const dropzone = target?.closest(".start-list-dropzone");
    const rowEl = target?.closest("[data-entry-id]") as HTMLElement | null;
    const entryId = dropzone ? null : (rowEl?.dataset.entryId ?? null);
    const rect = rowEl?.getBoundingClientRect();
    const after = rect ? event.clientY > rect.top + rect.height / 2 : false;
    reorderHandle.onDrop(entryId, after);
    reorderHandle.onRelease();
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
  };

  return (
    <li
      className={`start-list-row${scratch ? " start-list-row--scratch" : ""}${reorderHandle?.dragging ? " start-list-row--dragging" : ""}`}
      data-entry-id={row.entryId}
      data-drop-section={dropTargetProps?.["data-drop-section"]}
      onDragOver={dropTargetProps?.onDragOver}
      onDrop={dropTargetProps?.onDrop}
    >
      {showLeftReveal ? (
        <div className="start-list-row__reveal start-list-row__reveal--left start-list-row__reveal--active">
          {swipe.left ? actionLabel(swipe.left) : null}
        </div>
      ) : null}
      {showRightReveal ? (
        <div className="start-list-row__reveal start-list-row__reveal--right start-list-row__reveal--active">
          {swipe.right ? actionLabel(swipe.right) : null}
        </div>
      ) : null}
      <div
        className="start-list-row__surface"
        style={{
          transform: offset ? `translateX(${offset}px)` : undefined,
          zIndex: offset ? 2 : undefined,
        }}
        onPointerDown={onSurfacePointerDown}
        onPointerMove={onSurfacePointerMove}
        onPointerUp={onSurfacePointerUp}
        onPointerCancel={resetSwipe}
      >
        {reorderHandle ? (
          <button
            type="button"
            className="start-list-drag-handle"
            aria-label={reorderHandle["aria-label"]}
            tabIndex={reorderHandle.tabIndex}
            onKeyDown={reorderHandle.onKeyDown}
            onPointerDown={onHandlePointerDown}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={reorderHandle.onRelease}
          >
            <svg
              className="start-list-drag-grip"
              width="20"
              height="20"
              viewBox="0 0 20 20"
              aria-hidden
            >
              <circle cx="7" cy="6" r="1.5" fill="currentColor" />
              <circle cx="13" cy="6" r="1.5" fill="currentColor" />
              <circle cx="7" cy="10" r="1.5" fill="currentColor" />
              <circle cx="13" cy="10" r="1.5" fill="currentColor" />
              <circle cx="7" cy="14" r="1.5" fill="currentColor" />
              <circle cx="13" cy="14" r="1.5" fill="currentColor" />
            </svg>
          </button>
        ) : (
          <span className="start-list-drag-placeholder" aria-hidden />
        )}
        {position != null ? <span className="start-list-row__pos">{position}</span> : null}
        <span className="start-list-row__name">{label}</span>
        {scratchStatusLabel ? (
          <span className="start-list-row__badge">{scratchStatusLabel}</span>
        ) : null}
        {readOnlyStatus ? <span className="start-list-row__badge">{readOnlyStatus}</span> : null}
        {scratch && onClearScratch ? (
          <button
            type="button"
            className="button button--ghost button--small"
            disabled={statusPending}
            onClick={(event) => {
              event.stopPropagation();
              onClearScratch();
            }}
          >
            Restore
          </button>
        ) : null}
        {canSwipe && !scratch && !readOnlyStatus ? (
          <span className="start-list-row__desktop-actions">
            {swipe.right ? (
              <button
                type="button"
                className="button button--ghost button--small"
                disabled={statusPending}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSwipeAction("dns");
                }}
              >
                DNS
              </button>
            ) : null}
            {swipe.left ? (
              <button
                type="button"
                className="button button--ghost button--small"
                disabled={statusPending}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSwipeAction("wd");
                }}
              >
                Withdrawn
              </button>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}
