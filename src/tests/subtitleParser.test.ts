import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractYoutubeVideoId,
  findCueIndexAtTime,
  parseYoutubeJson3,
} from "../lib/subtitleParser.ts";

describe("extractYoutubeVideoId", () => {
  it("extracts video IDs from watch, shorts, live, and embed URLs", () => {
    assert.equal(
      extractYoutubeVideoId(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      ),
      "dQw4w9WgXcQ",
    );
    assert.equal(
      extractYoutubeVideoId(
        "https://www.youtube.com/shorts/abc123XYZ?feature=share",
      ),
      "abc123XYZ",
    );
    assert.equal(
      extractYoutubeVideoId("https://www.youtube.com/live/live98765"),
      "live98765",
    );
    assert.equal(extractYoutubeVideoId("https://www.youtube.com/"), "");
  });
});

describe("parseYoutubeJson3", () => {
  it("parses manual json3 cues, strips newlines, and resolves overlaps", () => {
    const cues = parseYoutubeJson3(
      {
        events: [
          { tStartMs: 0, segs: [{ utf8: "\n" }] },
          {
            tStartMs: 1000,
            dDurationMs: 3000,
            segs: [{ utf8: "Hello\n" }, { utf8: "world!" }],
          },
          {
            tStartMs: 3500,
            dDurationMs: 2000,
            segs: [{ utf8: "Second line." }],
          },
        ],
      },
      false,
    );

    assert.equal(cues.length, 2);
    assert.deepEqual(cues[0], {
      id: 0,
      startMs: 1000,
      endMs: 3500,
      text: "Hello world!",
    });
    assert.deepEqual(cues[1], {
      id: 1,
      startMs: 3500,
      endMs: 5500,
      text: "Second line.",
    });
  });

  it("merges ASR fragments into sentences on punctuation and pauses", () => {
    const cues = parseYoutubeJson3(
      {
        events: [
          {
            tStartMs: 1000,
            dDurationMs: 3000,
            segs: [{ utf8: "Today we are" }],
          },
          {
            tStartMs: 2200,
            dDurationMs: 3000,
            segs: [{ utf8: "building a translator." }],
          },
          {
            tStartMs: 3600,
            dDurationMs: 2500,
            segs: [{ utf8: "It works fast" }],
          },
          {
            tStartMs: 7000,
            dDurationMs: 2000,
            segs: [{ utf8: "after a long pause" }],
          },
        ],
      },
      true,
    );

    assert.equal(cues.length, 3);
    assert.equal(cues[0]?.text, "Today we are building a translator.");
    assert.equal(cues[0]?.startMs, 1000);
    assert.equal(cues[0]?.endMs, 3600);
    assert.equal(cues[1]?.text, "It works fast");
    assert.equal(cues[2]?.text, "after a long pause");
  });
});

describe("findCueIndexAtTime", () => {
  it("binary-searches active cue and returns -1 in gaps", () => {
    const cues = [
      { id: 0, startMs: 1000, endMs: 2500, text: "A" },
      { id: 1, startMs: 3000, endMs: 5000, text: "B" },
      { id: 2, startMs: 5000, endMs: 7000, text: "C" },
    ];

    assert.equal(findCueIndexAtTime(cues, 500), -1);
    assert.equal(findCueIndexAtTime(cues, 1000), 0);
    assert.equal(findCueIndexAtTime(cues, 2499), 0);
    assert.equal(findCueIndexAtTime(cues, 2500), -1);
    assert.equal(findCueIndexAtTime(cues, 4200), 1);
    assert.equal(findCueIndexAtTime(cues, 5000), 2);
    assert.equal(findCueIndexAtTime(cues, 7000), -1);
  });
});
