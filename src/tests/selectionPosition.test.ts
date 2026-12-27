import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computePopoverPosition,
  pickSelectionAnchorFromRects,
  type RectLike,
} from "../lib/selectionPosition.ts";

function rect(
  left: number,
  top: number,
  right: number,
  bottom: number,
): RectLike {
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

describe("pickSelectionAnchorFromRects", () => {
  it("picks the last line end for multi-line forward selections", () => {
    const line1 = rect(120, 200, 720, 224);
    const line2 = rect(120, 228, 300, 252);
    const anchor = pickSelectionAnchorFromRects(
      [line1, line2],
      { x: 140, y: 212 },
      { x: 302, y: 240 },
    );
    assert.deepEqual(anchor, { x: 300, anchorTop: 228, anchorBottom: 252 });
  });

  it("picks the first line start for backward drag selections", () => {
    const line1 = rect(160, 200, 720, 224);
    const line2 = rect(120, 228, 520, 252);
    const anchor = pickSelectionAnchorFromRects(
      [line1, line2],
      { x: 510, y: 240 },
      { x: 162, y: 212 },
    );
    assert.deepEqual(anchor, { x: 160, anchorTop: 200, anchorBottom: 224 });
  });

  it("falls back to cursor coordinates for 0x0 or oversized Shadow Host rects", () => {
    const collapsed = rect(0, 0, 0, 0);
    const oversized = rect(80, 100, 880, 900);
    assert.deepEqual(
      pickSelectionAnchorFromRects(
        [collapsed],
        { x: 300, y: 400 },
        { x: 380, y: 405 },
      ),
      { x: 380, anchorTop: 391, anchorBottom: 415 },
    );
    assert.deepEqual(
      pickSelectionAnchorFromRects(
        [oversized],
        { x: 300, y: 400 },
        { x: 420, y: 420 },
      ),
      { x: 420, anchorTop: 406, anchorBottom: 430 },
    );
  });

  it("guards against focus rect far from mouse release by snapping to nearby line rect", () => {
    const line1 = rect(120, 200, 720, 224);
    const line2 = rect(120, 228, 700, 252);
    const anchor = pickSelectionAnchorFromRects(
      [line1, line2],
      { x: 120, y: 212 },
      { x: 260, y: 212 },
    );
    assert.deepEqual(anchor, { x: 260, anchorTop: 200, anchorBottom: 224 });
  });
});

describe("computePopoverPosition", () => {
  it("places pill below selection normally and flips above near viewport bottom", () => {
    const normal = computePopoverPosition({
      mode: "pill",
      anchor: { x: 300, anchorTop: 200, anchorBottom: 224 },
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.deepEqual(normal, { x: 306, y: 230 });

    const nearBottom = computePopoverPosition({
      mode: "pill",
      anchor: { x: 300, anchorTop: 685, anchorBottom: 709 },
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.deepEqual(nearBottom, { x: 306, y: 649 });
  });

  it("flips card above anchorTop when there is not enough room below", () => {
    const pos = computePopoverPosition({
      mode: "card",
      anchor: { x: 500, anchorTop: 580, anchorBottom: 604 },
      viewportWidth: 1280,
      viewportHeight: 720,
      cardWidth: 320,
      cardHeight: 180,
    });
    assert.equal(pos.x, 480);
    assert.equal(pos.y, 392);
  });

  it("clamps card horizontally within viewport edges", () => {
    const rightEdge = computePopoverPosition({
      mode: "card",
      anchor: { x: 1240, anchorTop: 100, anchorBottom: 124 },
      viewportWidth: 1280,
      viewportHeight: 720,
      cardWidth: 320,
      cardHeight: 180,
    });
    assert.equal(rightEdge.x, 948);
    assert.equal(rightEdge.y, 132);
  });
});
