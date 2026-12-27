export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface SelectionAnchor {
  x: number;
  anchorTop: number;
  anchorBottom: number;
}

const MAX_INLINE_RECT_HEIGHT = 120;
const FOCUS_DISTANCE_GUARD_PX = 160;
const NEAR_LINE_VERTICAL_TOLERANCE_PX = 48;

function cursorFallback(upPt: Point2D | null): SelectionAnchor {
  if (upPt) {
    return {
      x: upPt.x,
      anchorTop: upPt.y - 14,
      anchorBottom: upPt.y + 10,
    };
  }
  return {
    x: 240,
    anchorTop: 110,
    anchorBottom: 130,
  };
}

export function pickSelectionAnchorFromRects(
  rects: readonly RectLike[],
  downPt: Point2D | null,
  upPt: Point2D | null,
): SelectionAnchor {
  const valid = rects.filter(
    (r) => r.width > 0 && r.height > 0 && r.height <= MAX_INLINE_RECT_HEIGHT,
  );
  if (valid.length === 0) {
    return cursorFallback(upPt);
  }

  const isBackward = Boolean(
    downPt &&
    upPt &&
    (upPt.y < downPt.y - 6 ||
      (Math.abs(upPt.y - downPt.y) <= 6 && upPt.x < downPt.x - 4)),
  );

  const focusRect = isBackward ? valid[0]! : valid[valid.length - 1]!;
  const candX = isBackward ? focusRect.left : focusRect.right;
  const candY = isBackward ? focusRect.top : focusRect.bottom;

  if (
    upPt &&
    Math.hypot(candX - upPt.x, candY - upPt.y) > FOCUS_DISTANCE_GUARD_PX
  ) {
    let bestRect: RectLike | null = null;
    let bestVertDist = Infinity;
    for (const r of valid) {
      const vertDist =
        upPt.y < r.top
          ? r.top - upPt.y
          : upPt.y > r.bottom
            ? upPt.y - r.bottom
            : 0;
      if (
        vertDist <= NEAR_LINE_VERTICAL_TOLERANCE_PX &&
        vertDist < bestVertDist
      ) {
        bestVertDist = vertDist;
        bestRect = r;
      }
    }
    if (bestRect) {
      return {
        x: Math.max(bestRect.left, Math.min(upPt.x, bestRect.right)),
        anchorTop: bestRect.top,
        anchorBottom: bestRect.bottom,
      };
    }
    return cursorFallback(upPt);
  }

  return {
    x: candX,
    anchorTop: focusRect.top,
    anchorBottom: focusRect.bottom,
  };
}

export function computePopoverPosition(params: {
  mode: "pill" | "card";
  anchor: SelectionAnchor;
  viewportWidth: number;
  viewportHeight: number;
  cardWidth?: number;
  cardHeight?: number;
}): Point2D {
  const { mode, anchor, viewportWidth, viewportHeight } = params;

  if (mode === "pill") {
    const size = 30;
    const edgePad = 8;
    const gap = 6;
    const left = Math.max(
      edgePad,
      Math.min(anchor.x + gap, viewportWidth - size - edgePad),
    );
    const belowTop = anchor.anchorBottom + gap;
    const top =
      belowTop + size <= viewportHeight - edgePad
        ? Math.max(edgePad, belowTop)
        : Math.max(edgePad, anchor.anchorTop - size - gap);
    return { x: left, y: top };
  }

  const w = params.cardWidth ?? 320;
  const h = params.cardHeight ?? 176;
  const edgePad = 12;
  const gap = 8;
  const left = Math.max(
    edgePad,
    Math.min(anchor.x - 20, viewportWidth - w - edgePad),
  );
  const belowTop = anchor.anchorBottom + gap;
  const aboveTop = anchor.anchorTop - h - gap;

  let top: number;
  if (belowTop + h <= viewportHeight - edgePad) {
    top = Math.max(edgePad, belowTop);
  } else if (
    aboveTop >= edgePad ||
    anchor.anchorTop > viewportHeight - anchor.anchorBottom
  ) {
    top = Math.max(edgePad, aboveTop);
  } else {
    top = Math.max(edgePad, Math.min(belowTop, viewportHeight - h - edgePad));
  }

  return { x: left, y: top };
}
