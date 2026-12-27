import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SubtitleCue } from "../lib/subtitleParser.ts";
import {
  SubtitleTranslationManager,
  isSameLanguageCode,
} from "../lib/subtitleTranslator.ts";

describe("isSameLanguageCode", () => {
  it("matches YouTube track language codes against supported target languages", () => {
    assert.equal(isSameLanguageCode("en", "en"), true);
    assert.equal(isSameLanguageCode("en-US", "en"), true);
    assert.equal(isSameLanguageCode("zh-Hans", "zh-CN"), true);
    assert.equal(isSameLanguageCode("zh-CN", "zh-CN"), true);
    assert.equal(isSameLanguageCode("zh-Hant", "zh-CN"), false);
    assert.equal(isSameLanguageCode("ja", "ja"), true);
    assert.equal(isSameLanguageCode("fr-FR", "fr"), true);
    assert.equal(isSameLanguageCode("es-419", "es"), true);
    assert.equal(isSameLanguageCode("en", "zh-CN"), false);
  });
});

describe("SubtitleTranslationManager", () => {
  it("skips provider calls when sourceLang already matches targetLang", async () => {
    const cues: SubtitleCue[] = [
      { id: 0, startMs: 0, endMs: 4000, text: "Already in English" },
      { id: 1, startMs: 4000, endMs: 8000, text: "Second English line" },
    ];
    let called = 0;
    const manager = new SubtitleTranslationManager({
      cues,
      sourceLang: "en-US",
      targetLang: "en",
      translateBatch: async () => {
        called += 1;
        return { translations: [], provider: "mock", isMock: false };
      },
    });

    manager.prioritizeAround(500);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(called, 0);
    assert.equal(manager.getTranslation(0), "Already in English");
    assert.equal(manager.getTranslation(1), "Second English line");
  });
  it("prioritizes cues within the sliding window around playback time and caches results", async () => {
    const cues: SubtitleCue[] = [
      { id: 0, startMs: 0, endMs: 5000, text: "First line" },
      { id: 1, startMs: 5000, endMs: 10000, text: "Second line" },
      { id: 2, startMs: 120_000, endMs: 125_000, text: "Far away line" },
      { id: 3, startMs: 125_000, endMs: 130_000, text: "这是一段中文原文" },
    ];

    const requestedBatches: string[][] = [];
    const updatedBatches: number[][] = [];

    const manager = new SubtitleTranslationManager({
      cues,
      targetLang: "zh-CN",
      videoTitle: "Demo Video",
      batchSize: 5,
      windowAheadMs: 30_000,
      translateBatch: async (items) => {
        requestedBatches.push(items);
        return {
          translations: items.map((s) => `译:${s}`),
          provider: "mock",
          isMock: false,
        };
      },
      onUpdate: (ids) => {
        updatedBatches.push(ids);
      },
    });

    manager.prioritizeAround(1000);
    await new Promise((r) => setTimeout(r, 15));

    // Only cues within [0, 31s] should be translated initially
    assert.equal(requestedBatches.length, 1);
    assert.deepEqual(requestedBatches[0], ["First line", "Second line"]);
    assert.equal(manager.getTranslation(0), "译:First line");
    assert.equal(manager.getTranslation(1), "译:Second line");
    assert.equal(manager.getTranslation(2), undefined);

    // Seeking to 121s translates cue 2 and skips same-language Chinese cue 3
    manager.prioritizeAround(121_000);
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(requestedBatches.length, 2);
    assert.deepEqual(requestedBatches[1], ["Far away line"]);
    assert.equal(manager.getTranslation(2), "译:Far away line");
    assert.equal(manager.getTranslation(3), "这是一段中文原文");
    assert.equal(updatedBatches.length, 2);
  });
});
