import { requestBatchTranslation } from "../lib/messaging.ts";
import { getSettings, onSettingsChanged } from "../lib/storage.ts";
import {
  extractYoutubeVideoId,
  findCueIndexAtTime,
  parseYoutubeJson3,
  type SubtitleCue,
} from "../lib/subtitleParser.ts";
import { SubtitleTranslationManager } from "../lib/subtitleTranslator.ts";
import type { NuancelySettings } from "../lib/types.ts";

const MESSAGE_SOURCE = "nuancely-yt-sub-hook";
const STYLE_ID = "nuancely-yt-sub-style";
const BTN_ID = "nuancely-yt-sub-toggle";
const OVERLAY_ID = "nuancely-yt-sub-overlay";
const PLAYER_ACTIVE_CLASS = "nuancely-yt-sub-active";
const MAX_CACHED_VIDEOS = 15;

interface CachedTrack {
  videoId: string;
  lang: string;
  isAsr: boolean;
  isAutoTranslated: boolean;
  cues: SubtitleCue[];
}

interface HookMessage {
  source?: string;
  type?: string;
  payload?: {
    videoId?: string;
    lang?: string;
    kind?: string;
    tlang?: string;
    url?: string;
    events?: unknown[];
  };
}

const SUBTITLE_CSS = `
#${BTN_ID} {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  vertical-align: top;
}
#${BTN_ID} .nuancely-yt-sub-icon {
  width: 24px;
  height: 24px;
  display: block;
  opacity: 0.9;
  transition: opacity 0.15s ease, transform 0.15s ease;
}
#${BTN_ID}:hover .nuancely-yt-sub-icon {
  opacity: 1;
}
#${BTN_ID}[data-active="true"] .nuancely-yt-sub-icon {
  opacity: 1;
}
#${BTN_ID} .nuancely-yt-sub-bar {
  position: absolute;
  left: 50%;
  bottom: 7px;
  transform: translateX(-50%);
  width: 20px;
  height: 3px;
  border-radius: 2px;
  background: #3ea6ff;
  opacity: 0;
  transition: opacity 0.15s ease;
}
#${BTN_ID}[data-active="true"] .nuancely-yt-sub-bar {
  opacity: 1;
}
#${BTN_ID}[data-loading="true"] .nuancely-yt-sub-bar {
  opacity: 0.85;
  animation: nuancely-yt-pulse 1.1s ease-in-out infinite;
}
@keyframes nuancely-yt-pulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}
.html5-video-player.${PLAYER_ACTIVE_CLASS} .ytp-caption-window-container {
  opacity: 0 !important;
  pointer-events: none !important;
}
#${OVERLAY_ID} {
  position: absolute;
  left: 50%;
  bottom: 10%;
  transform: translateX(-50%);
  z-index: 60;
  max-width: 84%;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  transition: bottom 0.18s ease;
  user-select: text;
}
.html5-video-player:not(.ytp-autohide) #${OVERLAY_ID} {
  bottom: 14%;
}
#${OVERLAY_ID} .nuancely-yt-sub-box {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 6px 14px;
  border-radius: 8px;
  background: rgba(10, 12, 16, 0.78);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.32);
  pointer-events: auto;
}
#${OVERLAY_ID} .nuancely-yt-sub-box:empty {
  display: none;
}
#${OVERLAY_ID} .nuancely-yt-sub-trans {
  color: #ffffff;
  font-size: clamp(16px, 2.05vw, 26px);
  font-weight: 500;
  line-height: 1.38;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
  word-break: break-word;
}
#${OVERLAY_ID} .nuancely-yt-sub-orig {
  color: rgba(255, 255, 255, 0.82);
  font-size: clamp(13px, 1.48vw, 19px);
  font-weight: 400;
  line-height: 1.35;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85);
  word-break: break-word;
}
#${OVERLAY_ID} .nuancely-yt-sub-status {
  color: rgba(255, 255, 255, 0.9);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(10, 12, 16, 0.78);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}
`;

function ensureStylesInjected() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = SUBTITLE_CSS;
  (document.head || document.documentElement).appendChild(style);
}

function createToggleIcon(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("class", "nuancely-yt-sub-icon");

  const rect = document.createElementNS(ns, "rect");
  rect.setAttribute("x", "2.5");
  rect.setAttribute("y", "4.5");
  rect.setAttribute("width", "19");
  rect.setAttribute("height", "15");
  rect.setAttribute("rx", "2.5");
  rect.setAttribute("stroke", "currentColor");
  rect.setAttribute("stroke-width", "1.7");

  const topLine = document.createElementNS(ns, "path");
  topLine.setAttribute("d", "M6 10h8M16 10h2");
  topLine.setAttribute("stroke", "#3ea6ff");
  topLine.setAttribute("stroke-width", "1.9");
  topLine.setAttribute("stroke-linecap", "round");

  const bottomLine = document.createElementNS(ns, "path");
  bottomLine.setAttribute("d", "M6 14.5h5M13 14.5h5");
  bottomLine.setAttribute("stroke", "currentColor");
  bottomLine.setAttribute("stroke-width", "1.7");
  bottomLine.setAttribute("stroke-linecap", "round");

  svg.appendChild(rect);
  svg.appendChild(topLine);
  svg.appendChild(bottomLine);
  return svg;
}

export default defineContentScript({
  matches: ["*://www.youtube.com/*", "*://m.youtube.com/*"],
  async main(ctx) {
    if (
      !document.documentElement ||
      document.documentElement.namespaceURI !== "http://www.w3.org/1999/xhtml"
    ) {
      return;
    }

    let settings: NuancelySettings = await getSettings();
    let currentVideoId = extractYoutubeVideoId(window.location.href);
    let enabled = false;
    let waitingForTrack = false;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    let statusTimer: ReturnType<typeof setTimeout> | undefined;
    let lastCueId = -2;
    let lastRenderKey = "";

    const trackCache = new Map<string, CachedTrack>();
    let translator: SubtitleTranslationManager | null = null;
    let boundVideo: HTMLVideoElement | null = null;
    let mountTimer: ReturnType<typeof setTimeout> | undefined;

    function getPlayerEl(): HTMLElement | null {
      return document.querySelector<HTMLElement>(".html5-video-player");
    }

    function getVideoEl(): HTMLVideoElement | null {
      return document.querySelector<HTMLVideoElement>(
        ".html5-video-player video.html5-main-video, video",
      );
    }

    function getVideoTitle(): string {
      const h1 = document.querySelector<HTMLElement>(
        "ytd-watch-metadata h1, #title h1",
      );
      return (h1?.textContent || document.title || "")
        .replace(/\s*-\s*YouTube\s*$/i, "")
        .trim();
    }

    function setCacheTrack(track: CachedTrack) {
      const existing = trackCache.get(track.videoId);
      if (existing && !existing.isAutoTranslated && track.isAutoTranslated) {
        return;
      }
      if (
        trackCache.size >= MAX_CACHED_VIDEOS &&
        !trackCache.has(track.videoId)
      ) {
        const oldestKey = trackCache.keys().next().value;
        if (oldestKey) trackCache.delete(oldestKey);
      }
      trackCache.set(track.videoId, track);
    }

    function syncButtonState() {
      const btn = document.getElementById(BTN_ID);
      if (!btn) return;
      btn.setAttribute("data-active", enabled ? "true" : "false");
      btn.setAttribute("data-loading", waitingForTrack ? "true" : "false");
      btn.setAttribute("aria-pressed", enabled ? "true" : "false");
      btn.title = enabled ? "关闭知意双语字幕" : "开启知意双语字幕";
      btn.style.display = settings.enableYoutubeSubtitles
        ? "inline-flex"
        : "none";
    }

    function syncPlayerActiveClass() {
      const player = getPlayerEl();
      if (!player) return;
      if (enabled && !waitingForTrack && trackCache.has(currentVideoId)) {
        player.classList.add(PLAYER_ACTIVE_CLASS);
      } else {
        player.classList.remove(PLAYER_ACTIVE_CLASS);
      }
    }

    function getOverlayEl(): HTMLElement | null {
      const player = getPlayerEl();
      if (!player) return null;
      let overlay = player.querySelector<HTMLElement>(`#${OVERLAY_ID}`);
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = OVERLAY_ID;
        player.appendChild(overlay);
      }
      return overlay;
    }

    function clearOverlay() {
      const overlay = document.getElementById(OVERLAY_ID);
      if (overlay) {
        overlay.replaceChildren();
      }
      lastCueId = -2;
      lastRenderKey = "";
    }

    function showStatusToast(message: string, autoClearMs = 0) {
      const overlay = getOverlayEl();
      if (!overlay) return;
      if (statusTimer) {
        clearTimeout(statusTimer);
        statusTimer = undefined;
      }
      const badge = document.createElement("div");
      badge.className = "nuancely-yt-sub-status";
      badge.textContent = message;
      overlay.replaceChildren(badge);
      lastRenderKey = `status:${message}`;
      if (autoClearMs > 0) {
        statusTimer = setTimeout(() => {
          statusTimer = undefined;
          if (!enabled) {
            clearOverlay();
          }
        }, autoClearMs);
      }
    }

    function renderCurrentCue(force = false) {
      if (!enabled || waitingForTrack) return;
      const track = trackCache.get(currentVideoId);
      const video = getVideoEl();
      if (!track || !video) return;

      const timeMs = Math.round(video.currentTime * 1000);
      translator?.prioritizeAround(timeMs);

      const idx = findCueIndexAtTime(track.cues, timeMs);
      if (idx === -1) {
        if (lastCueId !== -1) {
          clearOverlay();
          lastCueId = -1;
        }
        return;
      }

      const cue = track.cues[idx];
      if (!cue) return;

      const translated = translator?.getTranslation(cue.id);
      const mode = settings.subtitleDisplayMode;
      const renderKey = `${cue.id}|${mode}|${translated ?? ""}`;
      if (!force && renderKey === lastRenderKey) return;

      const overlay = getOverlayEl();
      if (!overlay) return;

      const box = document.createElement("div");
      box.className = "nuancely-yt-sub-box";

      // Translated line on top, original line below (user preference)
      if (translated) {
        const transEl = document.createElement("div");
        transEl.className = "nuancely-yt-sub-trans";
        transEl.textContent = translated;
        box.appendChild(transEl);

        if (mode === "bilingual" && translated !== cue.text) {
          const origEl = document.createElement("div");
          origEl.className = "nuancely-yt-sub-orig";
          origEl.textContent = cue.text;
          box.appendChild(origEl);
        }
      } else {
        const origEl = document.createElement("div");
        origEl.className = "nuancely-yt-sub-orig";
        origEl.textContent = cue.text;
        box.appendChild(origEl);
      }

      overlay.replaceChildren(box);
      lastCueId = cue.id;
      lastRenderKey = renderKey;
    }

    function disposeTranslator() {
      translator?.dispose();
      translator = null;
    }

    function startTranslatorForCurrentVideo() {
      const track = trackCache.get(currentVideoId);
      if (!track || track.cues.length === 0) return;

      disposeTranslator();
      waitingForTrack = false;
      if (waitTimer) {
        clearTimeout(waitTimer);
        waitTimer = undefined;
      }

      translator = new SubtitleTranslationManager({
        cues: track.cues,
        targetLang: settings.targetLang,
        sourceLang: track.lang,
        videoTitle: getVideoTitle(),
        translateBatch: (items, pageTitle) =>
          requestBatchTranslation({
            items,
            pageTitle,
            targetLang: settings.targetLang,
            style: settings.translationStyle,
          }),
        onUpdate: () => {
          renderCurrentCue(true);
        },
        onError: (err) => {
          console.debug("[Nuancely] subtitle batch error:", err);
        },
      });

      syncButtonState();
      syncPlayerActiveClass();
      renderCurrentCue(true);
    }

    function disableSubtitles(keepStatusToast = false) {
      enabled = false;
      waitingForTrack = false;
      if (waitTimer) {
        clearTimeout(waitTimer);
        waitTimer = undefined;
      }
      disposeTranslator();
      syncButtonState();
      syncPlayerActiveClass();
      if (!keepStatusToast) {
        clearOverlay();
      }
    }

    function triggerYoutubeCaptionFetch(): boolean {
      const ccBtn = document.querySelector<HTMLButtonElement>(
        ".ytp-subtitles-button",
      );
      if (!ccBtn) return false;
      const cs = window.getComputedStyle(ccBtn);
      if (ccBtn.disabled || cs.display === "none") return false;

      const isPressed = ccBtn.getAttribute("aria-pressed") === "true";
      if (!isPressed) {
        ccBtn.click();
      } else {
        // Toggle off and back on to trigger a fresh timedtext request
        ccBtn.click();
        setTimeout(() => {
          if (enabled && waitingForTrack) {
            ccBtn.click();
          }
        }, 120);
      }
      return true;
    }

    function enableSubtitles() {
      currentVideoId = extractYoutubeVideoId(window.location.href);
      if (!currentVideoId) return;

      enabled = true;
      if (trackCache.has(currentVideoId)) {
        startTranslatorForCurrentVideo();
        return;
      }

      waitingForTrack = true;
      syncButtonState();
      syncPlayerActiveClass();
      showStatusToast("知意：正在获取字幕轨…");

      const triggered = triggerYoutubeCaptionFetch();
      if (!triggered) {
        showStatusToast("当前视频无可用字幕", 2200);
        disableSubtitles(true);
        return;
      }

      if (waitTimer) clearTimeout(waitTimer);
      waitTimer = setTimeout(() => {
        waitTimer = undefined;
        if (enabled && waitingForTrack) {
          showStatusToast("当前视频无可用字幕", 2400);
          disableSubtitles(true);
        }
      }, 4000);
    }

    function handleToggleClick(e: MouseEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (enabled) {
        disableSubtitles();
      } else {
        enableSubtitles();
      }
    }

    const handleTimeUpdate = () => {
      renderCurrentCue();
    };

    const handleSeeked = () => {
      renderCurrentCue(true);
    };

    function bindVideoEvents() {
      const video = getVideoEl();
      if (video === boundVideo) return;
      if (boundVideo) {
        boundVideo.removeEventListener("timeupdate", handleTimeUpdate);
        boundVideo.removeEventListener("seeked", handleSeeked);
      }
      boundVideo = video;
      if (boundVideo) {
        boundVideo.addEventListener("timeupdate", handleTimeUpdate);
        boundVideo.addEventListener("seeked", handleSeeked);
      }
    }

    function ensurePlayerUiMounted() {
      ensureStylesInjected();
      bindVideoEvents();

      const controls = document.querySelector<HTMLElement>(
        ".ytp-right-controls",
      );
      if (!controls) return;

      let btn = document.getElementById(BTN_ID) as HTMLButtonElement | null;
      if (!btn || !controls.contains(btn)) {
        btn?.remove();
        btn = document.createElement("button");
        btn.id = BTN_ID;
        btn.type = "button";
        btn.className = "ytp-button";
        btn.setAttribute("aria-label", "知意双语字幕");
        btn.appendChild(createToggleIcon());

        const bar = document.createElement("span");
        bar.className = "nuancely-yt-sub-bar";
        btn.appendChild(bar);
        btn.addEventListener("click", handleToggleClick);

        const ccBtn = controls.querySelector(".ytp-subtitles-button");
        if (ccBtn && ccBtn.parentElement) {
          ccBtn.parentElement.insertBefore(btn, ccBtn);
        } else {
          controls.prepend(btn);
        }
      }

      syncButtonState();
      syncPlayerActiveClass();
    }

    function handleVideoNavigation() {
      const nextVideoId = extractYoutubeVideoId(window.location.href);
      if (nextVideoId === currentVideoId) return;
      currentVideoId = nextVideoId;
      disposeTranslator();
      clearOverlay();
      waitingForTrack = false;
      if (waitTimer) {
        clearTimeout(waitTimer);
        waitTimer = undefined;
      }

      if (!currentVideoId) {
        enabled = false;
        syncButtonState();
        syncPlayerActiveClass();
        return;
      }

      if (settings.enableYoutubeSubtitles && settings.subtitleAutoEnable) {
        enableSubtitles();
      } else {
        enabled = false;
        syncButtonState();
        syncPlayerActiveClass();
      }
    }

    const handleWindowMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as HookMessage | null;
      if (!data || data.source !== MESSAGE_SOURCE) return;

      if (data.type === "YT_NAVIGATE") {
        ensurePlayerUiMounted();
        handleVideoNavigation();
        return;
      }

      if (data.type === "TIMEDTEXT_TRACK" && data.payload?.events) {
        const videoId =
          data.payload.videoId?.trim() ||
          extractYoutubeVideoId(window.location.href);
        if (!videoId) return;

        const isAsr = data.payload.kind === "asr";
        const isAutoTranslated = Boolean(data.payload.tlang);
        const cues = parseYoutubeJson3(data.payload.events, isAsr);
        if (cues.length === 0) return;

        setCacheTrack({
          videoId,
          lang: data.payload.lang ?? "",
          isAsr,
          isAutoTranslated,
          cues,
        });

        if (videoId === currentVideoId) {
          if (enabled) {
            startTranslatorForCurrentVideo();
          } else if (
            settings.enableYoutubeSubtitles &&
            settings.subtitleAutoEnable
          ) {
            enableSubtitles();
          }
        }
      }
    };

    const stopWatchingSettings = onSettingsChanged((next) => {
      const prevLang = settings.targetLang;
      const prevStyle = settings.translationStyle;
      const prevEnabledFeature = settings.enableYoutubeSubtitles;
      const prevMode = settings.subtitleDisplayMode;
      settings = next;

      if (prevEnabledFeature && !next.enableYoutubeSubtitles && enabled) {
        disableSubtitles();
      } else if (
        enabled &&
        (prevLang !== next.targetLang || prevStyle !== next.translationStyle)
      ) {
        startTranslatorForCurrentVideo();
      } else if (enabled && prevMode !== next.subtitleDisplayMode) {
        renderCurrentCue(true);
      }
      syncButtonState();
    });

    window.addEventListener("message", handleWindowMessage);
    window.addEventListener("popstate", handleVideoNavigation);

    const observer = new MutationObserver(() => {
      if (mountTimer) return;
      mountTimer = setTimeout(() => {
        mountTimer = undefined;
        ensurePlayerUiMounted();
        handleVideoNavigation();
      }, 300);
    });

    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    ensurePlayerUiMounted();

    if (
      currentVideoId &&
      settings.enableYoutubeSubtitles &&
      settings.subtitleAutoEnable
    ) {
      enableSubtitles();
    }

    ctx.onInvalidated(() => {
      if (mountTimer) clearTimeout(mountTimer);
      if (waitTimer) clearTimeout(waitTimer);
      if (statusTimer) clearTimeout(statusTimer);
      observer.disconnect();
      stopWatchingSettings();
      window.removeEventListener("message", handleWindowMessage);
      window.removeEventListener("popstate", handleVideoNavigation);
      if (boundVideo) {
        boundVideo.removeEventListener("timeupdate", handleTimeUpdate);
        boundVideo.removeEventListener("seeked", handleSeeked);
      }
      disableSubtitles();
      document.getElementById(BTN_ID)?.remove();
      document.getElementById(OVERLAY_ID)?.remove();
      document.getElementById(STYLE_ID)?.remove();
    });
  },
});
