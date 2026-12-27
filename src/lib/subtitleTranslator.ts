import { isSameTargetLanguage } from "./siteRules.ts";
import { findCueIndexAtTime, type SubtitleCue } from "./subtitleParser.ts";
import type { TargetLanguage, TranslateBatchResult } from "./types.ts";

export interface SubtitleTranslatorOptions {
  cues: SubtitleCue[];
  targetLang: TargetLanguage;
  sourceLang?: string;
  videoTitle?: string;
  batchSize?: number;
  maxConcurrent?: number;
  windowAheadMs?: number;
  translateBatch: (
    items: string[],
    pageTitle?: string,
  ) => Promise<TranslateBatchResult>;
  onUpdate?: (cueIds: number[]) => void;
  onError?: (error: string) => void;
}

export function isSameLanguageCode(
  sourceLang: string | undefined,
  targetLang: TargetLanguage,
): boolean {
  const src = sourceLang?.trim().toLowerCase().replaceAll("_", "-") ?? "";
  if (!src) return false;
  const tgt = targetLang.toLowerCase();
  if (src === tgt) return true;
  if (tgt === "zh-cn") {
    return src === "zh" || src === "zh-hans" || src.startsWith("zh-cn");
  }
  const tgtBase = tgt.split("-")[0] ?? tgt;
  return src === tgtBase || src.startsWith(`${tgtBase}-`);
}

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_WINDOW_AHEAD_MS = 90_000;
const WINDOW_BEHIND_MS = 2_000;

export class SubtitleTranslationManager {
  private readonly cues: SubtitleCue[];
  private readonly targetLang: TargetLanguage;
  private readonly isSourceSameAsTarget: boolean;
  private readonly videoTitle?: string;
  private readonly batchSize: number;
  private readonly maxConcurrent: number;
  private readonly windowAheadMs: number;
  private readonly translateBatch: SubtitleTranslatorOptions["translateBatch"];
  private readonly onUpdate?: (cueIds: number[]) => void;
  private readonly onError?: (error: string) => void;

  private readonly translations = new Map<number, string>();
  private readonly inFlight = new Set<number>();
  private readonly failed = new Set<number>();

  private activeRequests = 0;
  private anchorTimeMs = 0;
  private disposed = false;

  constructor(options: SubtitleTranslatorOptions) {
    this.cues = options.cues;
    this.targetLang = options.targetLang;
    this.isSourceSameAsTarget = isSameLanguageCode(
      options.sourceLang,
      options.targetLang,
    );
    this.videoTitle = options.videoTitle;
    this.batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
    this.maxConcurrent = Math.max(
      1,
      options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT,
    );
    this.windowAheadMs = Math.max(
      10_000,
      options.windowAheadMs ?? DEFAULT_WINDOW_AHEAD_MS,
    );
    this.translateBatch = options.translateBatch;
    this.onUpdate = options.onUpdate;
    this.onError = options.onError;
  }

  getTranslation(cueId: number): string | undefined {
    return this.translations.get(cueId);
  }

  isCuePending(cueId: number): boolean {
    return this.inFlight.has(cueId);
  }

  getStats(): { total: number; translated: number; inFlight: number } {
    return {
      total: this.cues.length,
      translated: this.translations.size,
      inFlight: this.inFlight.size,
    };
  }

  prioritizeAround(timeMs: number) {
    if (this.disposed || this.cues.length === 0) return;
    this.anchorTimeMs = Math.max(0, timeMs);
    this.pump();
  }

  retryFailed() {
    if (this.disposed) return;
    this.failed.clear();
    this.pump();
  }

  dispose() {
    this.disposed = true;
    this.inFlight.clear();
  }

  private collectNextBatch(): SubtitleCue[] {
    if (this.cues.length === 0) return [];

    const windowStart = Math.max(0, this.anchorTimeMs - WINDOW_BEHIND_MS);
    const windowEnd = this.anchorTimeMs + this.windowAheadMs;

    let startIdx = findCueIndexAtTime(this.cues, this.anchorTimeMs);
    if (startIdx === -1) {
      startIdx = this.cues.findIndex((c) => c.endMs >= windowStart);
      if (startIdx === -1) return [];
    }

    const batch: SubtitleCue[] = [];
    for (let i = startIdx; i < this.cues.length; i += 1) {
      const cue = this.cues[i];
      if (!cue) break;
      if (cue.startMs > windowEnd) break;
      if (
        this.translations.has(cue.id) ||
        this.inFlight.has(cue.id) ||
        this.failed.has(cue.id)
      ) {
        continue;
      }
      if (
        this.isSourceSameAsTarget ||
        isSameTargetLanguage(cue.text, this.targetLang)
      ) {
        this.translations.set(cue.id, cue.text);
        continue;
      }
      batch.push(cue);
      if (batch.length >= this.batchSize) {
        break;
      }
    }

    return batch;
  }

  private pump() {
    while (!this.disposed && this.activeRequests < this.maxConcurrent) {
      const batch = this.collectNextBatch();
      if (batch.length === 0) break;
      void this.runBatch(batch);
    }
  }

  private async runBatch(batch: SubtitleCue[]) {
    this.activeRequests += 1;
    for (const cue of batch) {
      this.inFlight.add(cue.id);
    }

    try {
      const result = await this.translateBatch(
        batch.map((c) => c.text),
        this.videoTitle,
      );

      for (const cue of batch) {
        this.inFlight.delete(cue.id);
      }

      if (this.disposed) return;

      if (result.error) {
        for (const cue of batch) {
          this.failed.add(cue.id);
        }
        this.onError?.(result.error);
        return;
      }

      const updatedIds: number[] = [];
      for (let i = 0; i < batch.length; i += 1) {
        const cue = batch[i];
        if (!cue) continue;
        const translated = result.translations[i]?.trim();
        if (translated) {
          this.translations.set(cue.id, translated);
          this.failed.delete(cue.id);
          updatedIds.push(cue.id);
        } else {
          this.failed.add(cue.id);
        }
      }

      if (updatedIds.length > 0) {
        this.onUpdate?.(updatedIds);
      }
    } catch (error) {
      for (const cue of batch) {
        this.inFlight.delete(cue.id);
        this.failed.add(cue.id);
      }
      if (!this.disposed) {
        const msg = error instanceof Error ? error.message : String(error);
        this.onError?.(msg);
      }
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
      if (!this.disposed) {
        this.pump();
      }
    }
  }
}
