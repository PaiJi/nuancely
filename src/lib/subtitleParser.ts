export interface SubtitleCue {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

interface RawJson3Seg {
  utf8?: string;
  tOffsetMs?: number;
}

interface RawJson3Event {
  tStartMs?: number;
  dDurationMs?: number;
  aAppend?: number;
  segs?: RawJson3Seg[];
}

interface RawJson3Payload {
  events?: RawJson3Event[];
}

interface RawCue {
  startMs: number;
  endMs: number;
  text: string;
}

const SENTENCE_END_RE = /[.?!。？！…]["'”’)\]]*$/;
const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const ASR_MAX_GAP_MS = 700;
const ASR_MAX_DURATION_MS = 6500;
const ASR_MAX_CHARS_LATIN = 120;
const ASR_MAX_CHARS_CJK = 45;
const DEFAULT_FALLBACK_DURATION_MS = 3000;

export function extractYoutubeVideoId(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const v = parsed.searchParams.get("v")?.trim();
    if (v) return v;
    const match = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/);
    if (match?.[1]) return match[1].trim();
  } catch {
    // Ignore invalid URL
  }
  return "";
}

function cleanCueText(raw: string): string {
  return raw
    .replace(/\r?\n+/g, " ")
    .replace(/\u200B|\uFEFF/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function joinCueFragments(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  const lastChar = left[left.length - 1] ?? "";
  const firstChar = right[0] ?? "";
  if (CJK_CHAR_RE.test(lastChar) && CJK_CHAR_RE.test(firstChar)) {
    return `${left}${right}`;
  }
  if (/^[,.;:!?。，；：！？)\]'"”’]/.test(firstChar)) {
    return `${left}${right}`;
  }
  return `${left} ${right}`;
}

function isMostlyCjk(text: string): boolean {
  const cjkCount = (
    text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? []
  ).length;
  return cjkCount > text.length * 0.35;
}

function extractRawCues(raw: unknown): RawCue[] {
  if (!raw || typeof raw !== "object") return [];
  const events = Array.isArray(raw)
    ? (raw as RawJson3Event[])
    : Array.isArray((raw as RawJson3Payload).events)
      ? ((raw as RawJson3Payload).events ?? [])
      : [];

  const result: RawCue[] = [];
  for (const ev of events) {
    if (!ev || typeof ev !== "object" || !Array.isArray(ev.segs)) continue;
    if (typeof ev.tStartMs !== "number" || !Number.isFinite(ev.tStartMs)) {
      continue;
    }

    const joined = ev.segs
      .map((seg) => (typeof seg?.utf8 === "string" ? seg.utf8 : ""))
      .join("");
    const text = cleanCueText(joined);
    if (!text) continue;

    const startMs = Math.max(0, Math.round(ev.tStartMs));
    const rawDuration =
      typeof ev.dDurationMs === "number" &&
      Number.isFinite(ev.dDurationMs) &&
      ev.dDurationMs > 0
        ? Math.round(ev.dDurationMs)
        : DEFAULT_FALLBACK_DURATION_MS;

    result.push({
      startMs,
      endMs: startMs + rawDuration,
      text,
    });
  }

  result.sort((a, b) => a.startMs - b.startMs);
  return result;
}

function mergeAsrCues(rawCues: RawCue[]): RawCue[] {
  if (rawCues.length === 0) return [];

  // Normalize rolling-caption overlaps before grouping
  const normalized: RawCue[] = rawCues.map((cue, idx) => {
    const next = rawCues[idx + 1];
    let endMs = cue.endMs;
    if (next && next.startMs > cue.startMs && endMs > next.startMs) {
      endMs = next.startMs;
    }
    return {
      startMs: cue.startMs,
      endMs: Math.max(cue.startMs + 200, endMs),
      text: cue.text,
    };
  });

  const merged: RawCue[] = [];
  let current: RawCue | null = null;

  for (const item of normalized) {
    if (!current) {
      current = { ...item };
      continue;
    }

    const gapMs = item.startMs - current.endMs;
    const nextDurationMs = item.endMs - current.startMs;
    const candidateText = joinCueFragments(current.text, item.text);
    const maxChars = isMostlyCjk(candidateText)
      ? ASR_MAX_CHARS_CJK
      : ASR_MAX_CHARS_LATIN;

    const shouldBreak =
      SENTENCE_END_RE.test(current.text) ||
      gapMs > ASR_MAX_GAP_MS ||
      nextDurationMs > ASR_MAX_DURATION_MS ||
      candidateText.length > maxChars;

    if (shouldBreak) {
      merged.push(current);
      current = { ...item };
    } else {
      current.text = candidateText;
      current.endMs = Math.max(current.endMs, item.endMs);
    }
  }

  if (current) {
    merged.push(current);
  }
  return merged;
}

function finalizeCues(rawCues: RawCue[]): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (let i = 0; i < rawCues.length; i += 1) {
    const cur = rawCues[i];
    if (!cur) continue;
    const next = rawCues[i + 1];
    let endMs = cur.endMs;
    if (next && next.startMs > cur.startMs && endMs > next.startMs) {
      endMs = next.startMs;
    }
    if (endMs <= cur.startMs) {
      endMs = cur.startMs + 800;
    }
    cues.push({
      id: cues.length,
      startMs: cur.startMs,
      endMs,
      text: cur.text,
    });
  }
  return cues;
}

export function parseYoutubeJson3(raw: unknown, isAsr = false): SubtitleCue[] {
  const rawCues = extractRawCues(raw);
  if (rawCues.length === 0) return [];
  const grouped = isAsr ? mergeAsrCues(rawCues) : rawCues;
  return finalizeCues(grouped);
}

export function findCueIndexAtTime(
  cues: readonly SubtitleCue[],
  timeMs: number,
): number {
  if (cues.length === 0 || !Number.isFinite(timeMs)) return -1;

  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const cue = cues[mid];
    if (!cue) break;
    if (cue.startMs <= timeMs) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate === -1) return -1;
  const hit = cues[candidate];
  if (hit && timeMs >= hit.startMs && timeMs < hit.endMs) {
    return candidate;
  }
  return -1;
}
