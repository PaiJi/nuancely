import { mount, unmount } from "svelte";
import ContentOverlay, {
  type OverlayState,
} from "../components/ContentOverlay.svelte";
import overlayCss from "../components/overlay.css?inline";
import {
  HIDDEN_ORIG_ATTR,
  collectRoots,
  discoverTranslatableElements,
  extractSourceText,
  hideElementNonDestructive,
  hideOriginalInsideElement,
  isHeadingOrTitle,
  restoreOriginalContent,
  safeQueryAll,
  shouldInjectInside,
  showElementNonDestructive,
} from "../lib/domScanner.ts";
import {
  requestBatchTranslation,
  requestOpenPopupSettings,
  requestTranslation,
} from "../lib/messaging.ts";
import {
  pickSelectionAnchorFromRects,
  type Point2D,
  type RectLike,
  type SelectionAnchor,
} from "../lib/selectionPosition.ts";
import {
  DEFAULT_GLOBAL_RULE,
  isTranslatableText,
  resolveSiteRule,
  type ResolvedSiteRule,
} from "../lib/siteRules.ts";
import {
  getSettings,
  getSubscribedRules,
  onSettingsChanged,
  onSubscribedRulesChanged,
  saveSettings,
} from "../lib/storage.ts";
import {
  isHostHiddenForFloatingBall,
  type BilingualBlockStyle,
  type BilingualPageState,
  type NuancelySettings,
  type PageTranslationMode,
  type RuntimeMessage,
  type TranslateResult,
} from "../lib/types.ts";

const BILINGUAL_ATTR = "data-nuancely-bilingual";
const TRACKED_ATTR = "data-nuancely-tracked";
const FIX_STYLE_ID = "nuancely-fix-style";

const BATCH_MAX_ITEMS = 6;
const BATCH_MAX_CHARS = 2200;
const BATCH_DEBOUNCE_MS = 60;
const MAX_CONCURRENT_BATCHES = 2;
const MUTATION_THROTTLE_MS = 250;

interface PopoverState {
  mode: "hidden" | "pill" | "card";
  x: number;
  anchorTop: number;
  anchorBottom: number;
  sourceText: string;
  context: string;
  loading: boolean;
  result: TranslateResult | null;
}

function getShadowSelection(composedPath?: EventTarget[]): Selection | null {
  if (!composedPath) return null;
  for (const node of composedPath) {
    if (node instanceof ShadowRoot) {
      const fn = (node as unknown as { getSelection?: () => Selection | null })
        .getSelection;
      if (typeof fn === "function") {
        try {
          const sel = fn.call(node);
          if (sel && sel.rangeCount > 0 && sel.toString().trim().length > 0) {
            return sel;
          }
        } catch {
          // Ignore unsupported shadow getSelection
        }
      }
    }
  }
  return null;
}

function extractSelectionRects(
  selection: Selection | null,
  composedPath?: EventTarget[],
): RectLike[] {
  const shadowSel = getShadowSelection(composedPath);
  if (shadowSel && shadowSel.rangeCount > 0) {
    const srRects = Array.from(shadowSel.getRangeAt(0).getClientRects());
    if (srRects.length > 0) return srRects;
  }
  if (selection && selection.rangeCount > 0) {
    return Array.from(selection.getRangeAt(0).getClientRects());
  }
  return [];
}

interface PendingItem {
  el: HTMLElement;
  text: string;
  cacheKey: string;
}

interface FailedItem {
  text: string;
  cacheKey: string;
}

function getSelectionContext(selection: Selection): string {
  const anchor = selection.anchorNode;
  if (!anchor) return "";
  const el =
    anchor.nodeType === Node.ELEMENT_NODE
      ? (anchor as Element)
      : anchor.parentElement;
  const block = el?.closest("p, li, blockquote, h1, h2, h3, h4, td, dd");
  const text = block?.textContent?.trim() ?? "";
  return text.length > 500 ? text.slice(0, 500) : text;
}

function fingerprintText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(36)}`;
}

function getAttachedBilingualNode(el: HTMLElement): HTMLElement | null {
  const inside = el.querySelector<HTMLElement>(`:scope > [${BILINGUAL_ATTR}]`);
  if (inside) return inside;
  const next = el.nextElementSibling;
  if (next instanceof HTMLElement && next.hasAttribute(BILINGUAL_ATTR)) {
    return next;
  }
  return null;
}

function removeExistingTranslationFor(el: HTMLElement) {
  restoreOriginalContent(el);
  el.querySelectorAll(`:scope > [${BILINGUAL_ATTR}]`).forEach((n) =>
    n.remove(),
  );
  const next = el.nextElementSibling;
  if (next?.hasAttribute(BILINGUAL_ATTR)) {
    next.remove();
  }
}

function renderLoadingForElement(el: HTMLElement, fingerprint?: string) {
  removeExistingTranslationFor(el);

  const loader = document.createElement("span");
  loader.setAttribute(BILINGUAL_ATTR, "true");
  loader.setAttribute("data-nuancely-state", "loading");
  if (fingerprint) {
    loader.setAttribute("data-nuancely-for", fingerprint);
  }
  loader.setAttribute("aria-label", "正在翻译");
  loader.style.display = "inline-flex";
  loader.style.alignItems = "center";
  loader.style.marginLeft = "6px";
  loader.style.verticalAlign = "middle";
  loader.style.lineHeight = "1";
  loader.style.userSelect = "none";

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");

  const track = document.createElementNS(svgNS, "circle");
  track.setAttribute("cx", "8");
  track.setAttribute("cy", "8");
  track.setAttribute("r", "6");
  track.setAttribute("stroke", "rgba(43, 116, 184, 0.25)");
  track.setAttribute("stroke-width", "2");

  const arc = document.createElementNS(svgNS, "path");
  arc.setAttribute("d", "M14 8a6 6 0 0 0-6-6");
  arc.setAttribute("stroke", "#2B74B8");
  arc.setAttribute("stroke-width", "2");
  arc.setAttribute("stroke-linecap", "round");

  svg.style.display = "block";
  svg.style.willChange = "transform";
  svg.appendChild(track);
  svg.appendChild(arc);
  loader.appendChild(svg);

  el.appendChild(loader);
  svg.animate?.(
    [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
    { duration: 720, iterations: Infinity, easing: "linear" },
  );
}

function bindSafeAction(btn: HTMLElement, handler: () => void) {
  const stopOnly = (e: Event) => {
    e.stopPropagation();
  };
  btn.addEventListener("mousedown", stopOnly);
  btn.addEventListener("mouseup", stopOnly);
  btn.addEventListener("pointerdown", stopOnly);
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    handler();
  });
  btn.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      handler();
    }
  });
}

function applyExternalTypography(
  el: HTMLElement,
  node: HTMLElement,
  isTitle: boolean,
  copyColor: boolean,
) {
  try {
    const cs = window.getComputedStyle(el);
    if (cs.fontFamily) {
      node.style.fontFamily = cs.fontFamily;
    }
    if (copyColor && cs.color) {
      node.style.color = cs.color;
    }
    if (copyColor) {
      const parsedSize = Number.parseFloat(cs.fontSize);
      if (Number.isFinite(parsedSize) && parsedSize > 0) {
        const scale = isTitle ? 0.88 : 0.94;
        node.style.fontSize = `${Math.round(parsedSize * scale * 10) / 10}px`;
      }
    }
  } catch {
    // Fall back to inherited styles
  }
}

function renderTranslationForElement(
  el: HTMLElement,
  text: string,
  style: BilingualBlockStyle,
  pageMode: PageTranslationMode,
  rule: ResolvedSiteRule,
  fingerprint?: string,
) {
  removeExistingTranslationFor(el);

  const injectInside = shouldInjectInside(el, rule);
  const isTitle = isHeadingOrTitle(el);

  if (pageMode === "replace") {
    if (injectInside) {
      const directLink =
        el.tagName !== "A" && !el.closest("a")
          ? el.querySelector<HTMLAnchorElement>(":scope > a[href]")
          : null;
      const node = directLink
        ? document.createElement("a")
        : document.createElement("span");
      node.setAttribute(BILINGUAL_ATTR, "true");
      node.setAttribute("data-nuancely-state", "done");
      node.setAttribute("data-nuancely-mode", "replace");
      if (fingerprint) {
        node.setAttribute("data-nuancely-for", fingerprint);
      }
      if (directLink && node instanceof HTMLAnchorElement) {
        node.href = directLink.href;
        if (directLink.target) node.target = directLink.target;
        if (directLink.rel) node.rel = directLink.rel;
        try {
          const linkStyle = window.getComputedStyle(directLink);
          if (linkStyle.color) node.style.color = linkStyle.color;
          if (linkStyle.textDecoration) {
            node.style.textDecoration = linkStyle.textDecoration;
          }
        } catch {
          node.style.color = "inherit";
        }
      } else {
        node.style.color = "inherit";
      }
      node.style.font = "inherit";
      node.style.lineHeight = "inherit";
      node.style.letterSpacing = "inherit";
      node.style.opacity = "1";
      node.style.whiteSpace = "pre-wrap";
      node.style.wordBreak = "break-word";
      node.textContent = text;
      hideOriginalInsideElement(el, BILINGUAL_ATTR);
      el.appendChild(node);
      return;
    }

    const node = document.createElement("div");
    node.setAttribute(BILINGUAL_ATTR, "true");
    node.setAttribute("data-nuancely-state", "done");
    node.setAttribute("data-nuancely-mode", "replace");
    if (fingerprint) {
      node.setAttribute("data-nuancely-for", fingerprint);
    }
    node.textContent = text;

    try {
      const cs = window.getComputedStyle(el);
      node.style.display = cs.display === "inline" ? "inline" : "block";
      if (cs.fontFamily) node.style.fontFamily = cs.fontFamily;
      if (cs.fontSize) node.style.fontSize = cs.fontSize;
      if (cs.fontWeight) node.style.fontWeight = cs.fontWeight;
      if (cs.lineHeight) node.style.lineHeight = cs.lineHeight;
      if (cs.letterSpacing) node.style.letterSpacing = cs.letterSpacing;
      if (cs.color) node.style.color = cs.color;
      if (cs.textAlign) node.style.textAlign = cs.textAlign;
      if (cs.marginTop) node.style.marginTop = cs.marginTop;
      if (cs.marginBottom) node.style.marginBottom = cs.marginBottom;
    } catch {
      node.style.display = "block";
    }
    node.style.opacity = "1";
    node.style.whiteSpace = "pre-wrap";
    node.style.wordBreak = "break-word";

    el.insertAdjacentElement("afterend", node);
    hideElementNonDestructive(el);
    return;
  }

  const node = document.createElement(injectInside ? "span" : "div");
  node.setAttribute(BILINGUAL_ATTR, "true");
  node.setAttribute("data-nuancely-state", "done");
  node.setAttribute("data-nuancely-mode", "bilingual");
  if (fingerprint) {
    node.setAttribute("data-nuancely-for", fingerprint);
  }
  node.textContent = text;

  node.style.display = "block";
  node.style.fontWeight = isTitle ? "500" : "400";
  node.style.fontSize = isTitle ? "0.88em" : "0.94em";
  node.style.lineHeight = isTitle ? "1.45" : "1.6";
  node.style.marginTop = isTitle ? "4px" : "6px";
  node.style.marginBottom = injectInside
    ? isTitle
      ? "2px"
      : "4px"
    : isTitle
      ? "8px"
      : "10px";
  node.style.color = "inherit";
  node.style.opacity = "0.86";
  node.style.textDecoration = "none";
  node.style.whiteSpace = "pre-wrap";
  node.style.wordBreak = "break-word";

  if (!injectInside) {
    applyExternalTypography(el, node, isTitle, true);
  }

  if (style === "underline") {
    node.style.borderBottom = "1.5px dashed rgba(29, 91, 150, 0.52)";
    node.style.paddingBottom = "3px";
  } else {
    node.style.borderLeft = "3px solid rgba(29, 91, 150, 0.72)";
    node.style.paddingLeft = "10px";
  }

  if (injectInside) {
    el.appendChild(node);
  } else {
    el.insertAdjacentElement("afterend", node);
  }
}

function renderErrorForElement(
  el: HTMLElement,
  errorText: string,
  style: BilingualBlockStyle,
  rule: ResolvedSiteRule,
  onRetryOne: () => void,
  onRetryAll: () => void,
  fingerprint?: string,
) {
  removeExistingTranslationFor(el);

  const injectInside = shouldInjectInside(el, rule);
  const isTitle = isHeadingOrTitle(el);
  const node = document.createElement(injectInside ? "span" : "div");
  node.setAttribute(BILINGUAL_ATTR, "true");
  node.setAttribute("data-nuancely-state", "error");
  if (fingerprint) {
    node.setAttribute("data-nuancely-for", fingerprint);
  }

  node.style.display = "block";
  node.style.fontWeight = "400";
  node.style.fontSize = "12px";
  node.style.lineHeight = "1.5";
  if (!injectInside) {
    applyExternalTypography(el, node, isTitle, false);
  }
  node.style.marginTop = isTitle ? "4px" : "6px";
  node.style.marginBottom = injectInside
    ? isTitle
      ? "2px"
      : "4px"
    : isTitle
      ? "8px"
      : "10px";
  node.style.color = "#ef4444";
  node.style.opacity = "0.95";
  node.style.textDecoration = "none";
  node.style.whiteSpace = "normal";
  node.style.wordBreak = "break-word";

  if (style === "underline") {
    node.style.borderBottom = "1.5px dashed rgba(239, 68, 68, 0.52)";
    node.style.paddingBottom = "3px";
  } else {
    node.style.borderLeft = "3px solid rgba(239, 68, 68, 0.72)";
    node.style.paddingLeft = "10px";
  }

  const msgSpan = document.createElement("span");
  msgSpan.style.marginRight = "8px";
  msgSpan.textContent = `翻译失败：${errorText.replace(/^翻译失败：/, "")}`;

  const retryBtn = document.createElement("span");
  retryBtn.setAttribute("role", "button");
  retryBtn.setAttribute("tabindex", "0");
  retryBtn.setAttribute("data-nuancely-action", "retry");
  retryBtn.textContent = "↻ 重试";
  retryBtn.style.display = "inline";
  retryBtn.style.marginRight = "8px";
  retryBtn.style.color = "#ef4444";
  retryBtn.style.fontSize = "12px";
  retryBtn.style.fontWeight = "500";
  retryBtn.style.textDecoration = "underline";
  retryBtn.style.textUnderlineOffset = "2px";
  retryBtn.style.cursor = "pointer";
  retryBtn.style.userSelect = "none";
  bindSafeAction(retryBtn, onRetryOne);

  const retryAllBtn = document.createElement("span");
  retryAllBtn.setAttribute("role", "button");
  retryAllBtn.setAttribute("tabindex", "0");
  retryAllBtn.setAttribute("data-nuancely-action", "retry-all");
  retryAllBtn.style.display = "none";
  retryAllBtn.style.color = "#2b74b8";
  retryAllBtn.style.fontSize = "12px";
  retryAllBtn.style.fontWeight = "500";
  retryAllBtn.style.textDecoration = "underline";
  retryAllBtn.style.textUnderlineOffset = "2px";
  retryAllBtn.style.cursor = "pointer";
  retryAllBtn.style.userSelect = "none";
  bindSafeAction(retryAllBtn, onRetryAll);

  node.appendChild(msgSpan);
  node.appendChild(retryBtn);
  node.appendChild(retryAllBtn);

  if (injectInside) {
    el.appendChild(node);
  } else {
    el.insertAdjacentElement("afterend", node);
  }
}

function injectFixStyle(css?: string) {
  document.getElementById(FIX_STYLE_ID)?.remove();
  if (!css?.trim()) return;
  const styleEl = document.createElement("style");
  styleEl.id = FIX_STYLE_ID;
  styleEl.textContent = css;
  (document.head || document.documentElement).appendChild(styleEl);
}

function removeFixStyle() {
  document.getElementById(FIX_STYLE_ID)?.remove();
}

export default defineContentScript({
  matches: ["<all_urls>"],
  cssInjectionMode: "manual",
  async main(ctx) {
    let settings: NuancelySettings = await getSettings();
    let subscribedRules = (await getSubscribedRules()).rules;

    const isTopFrame = window === window.top;
    let ballMenuOpen = false;
    let isFullscreen = Boolean(document.fullscreenElement);

    function getCurrentHost(): string {
      return window.location.hostname.trim().toLowerCase();
    }

    let bilingualActive = false;
    let activeRule: ResolvedSiteRule = DEFAULT_GLOBAL_RULE;
    let currentUrl = window.location.href;
    let sessionId = 0;
    let lastScanStats = { rawHits: 0, excludedHits: 0, sameLangHits: 0 };

    let intersectionObserver: IntersectionObserver | null = null;
    let mutationObserver: MutationObserver | null = null;
    let mutationTimer: ReturnType<typeof setTimeout> | undefined;
    let batchTimer: ReturnType<typeof setTimeout> | undefined;
    let initialScanTimer: ReturnType<typeof setTimeout> | undefined;
    let initialScanPending = false;

    const translationCache = new Map<string, string>();
    const pendingElements: PendingItem[] = [];
    const failedItems = new Map<HTMLElement, FailedItem>();
    let inFlightElements = new WeakSet<HTMLElement>();
    let observedElements = new WeakMap<HTMLElement, string>();
    let candidateTexts = new WeakMap<HTMLElement, string>();
    let activeBatchCount = 0;

    let state: PopoverState = {
      mode: "hidden",
      x: 0,
      anchorTop: 0,
      anchorBottom: 0,
      sourceText: "",
      context: "",
      loading: false,
      result: null,
    };

    let pointerDownPt: Point2D | null = null;
    let lastContextPt: Point2D | null = null;
    let mouseUpTimer: ReturnType<typeof setTimeout> | undefined;

    let overlayApp: Record<string, unknown> | null = null;
    let updateOverlay: ((next: OverlayState) => void) | null = null;

    function buildOverlayState(): OverlayState {
      const host = getCurrentHost();
      return {
        popover: {
          mode: state.mode,
          x: state.x,
          anchorTop: state.anchorTop,
          anchorBottom: state.anchorBottom,
          sourceText: state.sourceText,
          loading: state.loading,
          result: state.result,
        },
        ball: {
          visible:
            isTopFrame &&
            settings.enableFloatingBall &&
            (!host ||
              !isHostHiddenForFloatingBall(
                host,
                settings.floatingBallHiddenHosts,
              )) &&
            !isFullscreen,
          canHideForSite: Boolean(host),
          side: settings.floatingBallSide,
          topPercent: settings.floatingBallTopPercent,
          bilingualActive,
          translating:
            state.loading ||
            (bilingualActive &&
              (initialScanPending ||
                activeBatchCount > 0 ||
                pendingElements.length > 0)),
          failedCount: failedItems.size,
          targetLang: settings.targetLang,
          translationStyle: settings.translationStyle,
          pageTranslationMode: settings.pageTranslationMode,
          bilingualBlockStyle: settings.bilingualBlockStyle,
          menuOpen: ballMenuOpen,
        },
      };
    }

    function syncOverlay() {
      updateOverlay?.(buildOverlayState());
    }

    function getPromptSignature(s: NuancelySettings): string {
      return fingerprintText(
        `${s.systemPrompt}|${s.stylePrompts[s.translationStyle] ?? ""}`,
      );
    }

    const stopWatchingSettings = onSettingsChanged((next) => {
      const prevLang = settings.targetLang;
      const prevStyle = settings.translationStyle;
      const prevPageMode = settings.pageTranslationMode;
      const prevBlockStyle = settings.bilingualBlockStyle;
      const prevPromptSig = getPromptSignature(settings);
      const nextPromptSig = getPromptSignature(next);
      settings = next;
      if (
        bilingualActive &&
        (prevLang !== next.targetLang ||
          prevStyle !== next.translationStyle ||
          prevPageMode !== next.pageTranslationMode ||
          prevBlockStyle !== next.bilingualBlockStyle ||
          prevPromptSig !== nextPromptSig)
      ) {
        stopBilingual();
        startBilingual();
      } else {
        syncOverlay();
      }
    });
    const stopWatchingRules = onSubscribedRulesChanged((state) => {
      subscribedRules = state.rules;
      if (bilingualActive) {
        activeRule = resolveSiteRule(
          window.location.href,
          window.location.hostname,
          subscribedRules,
        );
        injectFixStyle(activeRule.fixStyle);
        scanAndObserve();
      }
    });

    function hidePopover() {
      state = {
        ...state,
        mode: "hidden",
        loading: false,
        result: null,
      };
      syncOverlay();
    }

    async function runSelectionTranslation(
      text: string,
      context: string,
      anchor: SelectionAnchor,
    ) {
      const clean = text.trim();
      if (!clean) return;

      state = {
        mode: "card",
        x: anchor.x,
        anchorTop: anchor.anchorTop,
        anchorBottom: anchor.anchorBottom,
        sourceText: clean,
        context,
        loading: true,
        result: null,
      };
      syncOverlay();

      const result = await requestTranslation({
        text: clean,
        context,
        pageTitle: document.title,
        targetLang: settings.selectionTargetLang,
        style: settings.selectionTranslationStyle,
      });

      if (state.mode !== "card" || state.sourceText !== clean) return;
      state = {
        ...state,
        loading: false,
        result,
      };
      syncOverlay();
    }

    const ui = await createShadowRootUi(ctx, {
      name: "nuancely-selection-ui",
      position: "overlay",
      anchor: "html",
      css: overlayCss,
      onMount(container) {
        overlayApp = mount(ContentOverlay, {
          target: container,
          props: {
            initialState: buildOverlayState(),
            registerUpdater: (fn) => {
              updateOverlay = fn;
            },
            onTranslateClick: () => {
              void runSelectionTranslation(state.sourceText, state.context, {
                x: state.x,
                anchorTop: state.anchorTop,
                anchorBottom: state.anchorBottom,
              });
            },
            onClosePopover: () => {
              hidePopover();
            },
            onToggleBilingual: () => {
              toggleBilingual();
            },
            onRescanPage: () => {
              rescanBilingual();
            },
            onRetryFailed: () => {
              retryAllFailed();
            },
            onToggleBallMenu: (open) => {
              ballMenuOpen = open;
              syncOverlay();
            },
            onUpdatePagePrefs: (patch) => {
              void saveSettings(patch);
            },
            onUpdateBallPosition: (side, topPercent) => {
              settings = {
                ...settings,
                floatingBallSide: side,
                floatingBallTopPercent: topPercent,
              };
              syncOverlay();
              void saveSettings({
                floatingBallSide: side,
                floatingBallTopPercent: topPercent,
              });
            },
            onHideBallForSite: () => {
              const host = getCurrentHost();
              if (!host) return;
              const nextHosts = Array.from(
                new Set([...settings.floatingBallHiddenHosts, host]),
              );
              ballMenuOpen = false;
              settings = { ...settings, floatingBallHiddenHosts: nextHosts };
              syncOverlay();
              void saveSettings({ floatingBallHiddenHosts: nextHosts });
            },
            onOpenSettings: () => {
              ballMenuOpen = false;
              syncOverlay();
              void requestOpenPopupSettings();
            },
          },
        });
        return container;
      },
      onRemove() {
        updateOverlay = null;
        if (overlayApp) {
          unmount(overlayApp);
          overlayApp = null;
        }
      },
    });
    ui.mount();

    function makeCacheKey(text: string): string {
      return `${settings.targetLang}|${settings.translationStyle}|${getPromptSignature(settings)}|${text}`;
    }

    function pruneDisconnectedFailures() {
      for (const el of failedItems.keys()) {
        if (!el.isConnected) {
          failedItems.delete(el);
        }
      }
    }

    function getPageState(): BilingualPageState {
      pruneDisconnectedFailures();
      let matchedCount = 0;
      let translatedCount = 0;
      if (bilingualActive) {
        const allRoots = collectRoots(document, ui.shadowHost);
        for (const r of allRoots) {
          matchedCount += safeQueryAll(r, `[${TRACKED_ATTR}]`).length;
          translatedCount += safeQueryAll(
            r,
            `[${BILINGUAL_ATTR}][data-nuancely-state="done"]`,
          ).length;
        }
      }
      return {
        active: bilingualActive,
        failedCount: failedItems.size,
        matchedCount,
        translatedCount,
        ruleId: activeRule.id,
        rawHits: lastScanStats.rawHits,
        sameLangHits: lastScanStats.sameLangHits,
      };
    }

    function syncRetryAllButtons() {
      pruneDisconnectedFailures();
      const count = failedItems.size;
      const allRoots = collectRoots(document, ui.shadowHost);
      for (const r of allRoots) {
        safeQueryAll(r, '[data-nuancely-action="retry-all"]').forEach((btn) => {
          if (count > 1) {
            btn.style.display = "inline";
            btn.textContent = `重试全部 (${count})`;
          } else {
            btn.style.display = "none";
          }
        });
      }
    }

    function markItemFailed(item: PendingItem, errorMsg: string) {
      if (!item.el.isConnected) return;
      const fp = fingerprintText(item.text);
      failedItems.set(item.el, { text: item.text, cacheKey: item.cacheKey });
      item.el.setAttribute(TRACKED_ATTR, fp);
      renderErrorForElement(
        item.el,
        errorMsg,
        settings.bilingualBlockStyle,
        activeRule,
        () => retrySingleElement(item.el),
        () => {
          retryAllFailed();
        },
        fp,
      );
    }

    function queueItemForTranslation(
      el: HTMLElement,
      text: string,
      cacheKey: string,
      suppressSync = false,
    ) {
      if (!bilingualActive || !el.isConnected || inFlightElements.has(el)) {
        return;
      }
      const fp = fingerprintText(text);
      el.setAttribute(TRACKED_ATTR, fp);
      failedItems.delete(el);

      const cached = translationCache.get(cacheKey);
      if (cached) {
        renderTranslationForElement(
          el,
          cached,
          settings.bilingualBlockStyle,
          settings.pageTranslationMode,
          activeRule,
          fp,
        );
        syncRetryAllButtons();
        return;
      }

      inFlightElements.add(el);
      renderLoadingForElement(el, fp);
      syncRetryAllButtons();
      pendingElements.push({ el, text, cacheKey });
      if (!suppressSync) {
        syncOverlay();
      }
      scheduleBatchFlush();
    }

    function retrySingleElement(el: HTMLElement) {
      if (!bilingualActive || !el.isConnected) return;
      const saved = failedItems.get(el);
      const text =
        saved?.text ?? extractSourceText(el, BILINGUAL_ATTR, activeRule);
      if (!text) return;
      queueItemForTranslation(el, text, makeCacheKey(text));
    }

    function retryAllFailed(): BilingualPageState {
      if (!bilingualActive) return getPageState();
      pruneDisconnectedFailures();
      const entries = Array.from(failedItems.entries());
      for (const [el, info] of entries) {
        queueItemForTranslation(el, info.text, makeCacheKey(info.text));
      }
      syncOverlay();
      return getPageState();
    }

    function scheduleBatchFlush() {
      if (batchTimer) return;
      batchTimer = setTimeout(() => {
        batchTimer = undefined;
        flushBatches();
      }, BATCH_DEBOUNCE_MS);
    }

    function flushBatches() {
      while (
        activeBatchCount < MAX_CONCURRENT_BATCHES &&
        pendingElements.length > 0 &&
        bilingualActive
      ) {
        const batch: PendingItem[] = [];
        let charSum = 0;

        while (pendingElements.length > 0 && batch.length < BATCH_MAX_ITEMS) {
          const next = pendingElements[0];
          if (!next) break;
          if (
            batch.length > 0 &&
            charSum + next.text.length > BATCH_MAX_CHARS
          ) {
            break;
          }
          pendingElements.shift();
          batch.push(next);
          charSum += next.text.length;
        }

        if (batch.length === 0) break;
        void runBatch(batch, sessionId);
      }
    }

    async function runBatch(batch: PendingItem[], runSessionId: number) {
      activeBatchCount += 1;
      syncOverlay();
      try {
        const result = await requestBatchTranslation({
          items: batch.map((b) => b.text),
          pageTitle: document.title,
        });

        for (const item of batch) {
          inFlightElements.delete(item.el);
        }

        if (!bilingualActive || runSessionId !== sessionId) return;

        if (result.error) {
          console.debug("[Nuancely] batch error:", result.error);
          for (const item of batch) {
            markItemFailed(item, result.error);
          }
          syncRetryAllButtons();
          return;
        }

        for (let i = 0; i < batch.length; i += 1) {
          const item = batch[i];
          if (!item || !item.el.isConnected) continue;
          const translated = result.translations[i];
          if (!translated) {
            markItemFailed(item, "未获取到该段译文");
            continue;
          }
          failedItems.delete(item.el);
          if (!result.isMock) {
            translationCache.set(item.cacheKey, translated);
          }
          const fp = fingerprintText(item.text);
          item.el.setAttribute(TRACKED_ATTR, fp);
          renderTranslationForElement(
            item.el,
            translated,
            settings.bilingualBlockStyle,
            settings.pageTranslationMode,
            activeRule,
            fp,
          );
        }
        syncRetryAllButtons();
      } catch (error) {
        for (const item of batch) {
          inFlightElements.delete(item.el);
        }
        if (!bilingualActive || runSessionId !== sessionId) return;
        const msg = error instanceof Error ? error.message : String(error);
        for (const item of batch) {
          markItemFailed(item, msg);
        }
        syncRetryAllButtons();
      } finally {
        for (const item of batch) {
          inFlightElements.delete(item.el);
        }
        activeBatchCount = Math.max(0, activeBatchCount - 1);
        syncOverlay();
        if (bilingualActive && pendingElements.length > 0) {
          flushBatches();
        }
      }
    }

    function enqueueElement(el: HTMLElement, suppressSync = false) {
      if (!bilingualActive || !el.isConnected) return;
      const text =
        candidateTexts.get(el) ??
        extractSourceText(el, BILINGUAL_ATTR, activeRule);
      if (
        !isTranslatableText(
          text,
          settings.targetLang,
          activeRule.id !== "default" || isHeadingOrTitle(el),
        )
      ) {
        return;
      }

      queueItemForTranslation(el, text, makeCacheKey(text), suppressSync);
    }

    function isNearViewport(el: HTMLElement, marginPx = 320): boolean {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const vh =
        window.innerHeight || document.documentElement.clientHeight || 0;
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      return (
        rect.bottom >= -marginPx &&
        rect.top <= vh + marginPx &&
        rect.right >= -marginPx &&
        rect.left <= vw + marginPx
      );
    }

    function scanAndObserve(options?: { force?: boolean }) {
      if (!bilingualActive || !intersectionObserver) return;
      const force = Boolean(options?.force);
      const { items: candidates, stats } = discoverTranslatableElements({
        root: document,
        bilingualAttr: BILINGUAL_ATTR,
        targetLang: settings.targetLang,
        skipHost: ui.shadowHost,
        rule: activeRule,
      });
      lastScanStats = stats;
      console.debug("[Nuancely] scan", {
        rule: activeRule.id,
        force,
        ...stats,
        accepted: candidates.length,
      });

      for (const { el, text } of candidates) {
        const fp = fingerprintText(text);
        const prevFp = el.getAttribute(TRACKED_ATTR);
        const attached = getAttachedBilingualNode(el);
        const isPendingQueued = pendingElements.some((p) => p.el === el);

        if (prevFp === fp) {
          if (inFlightElements.has(el) || isPendingQueued) continue;
          const attachedState = attached?.getAttribute("data-nuancely-state");
          if (
            attached &&
            attached.getAttribute("data-nuancely-for") === fp &&
            (attachedState === "done" || attachedState === "error")
          ) {
            continue;
          }
          if (!force && observedElements.get(el) === fp) continue;
          if (force) {
            intersectionObserver.unobserve(el);
            observedElements.delete(el);
            if (attached && attachedState === "loading") {
              removeExistingTranslationFor(el);
            }
          }
        } else if (prevFp && prevFp !== fp) {
          // DOM node was recycled by a virtualized list framework
          removeExistingTranslationFor(el);
          failedItems.delete(el);
          intersectionObserver.unobserve(el);
          observedElements.delete(el);
        }

        el.setAttribute(TRACKED_ATTR, fp);
        candidateTexts.set(el, text);
        if (force && isNearViewport(el, 320)) {
          enqueueElement(el, true);
        } else {
          observedElements.set(el, fp);
          intersectionObserver.observe(el);
        }
      }
    }

    function rescanBilingual(): BilingualPageState {
      if (!bilingualActive) {
        startBilingual();
        return getPageState();
      }
      currentUrl = window.location.href;
      activeRule = resolveSiteRule(
        window.location.href,
        window.location.hostname,
        subscribedRules,
      );
      injectFixStyle(activeRule?.fixStyle);
      pruneDisconnectedFailures();
      for (let i = pendingElements.length - 1; i >= 0; i -= 1) {
        if (!pendingElements[i]?.el.isConnected) {
          pendingElements.splice(i, 1);
        }
      }
      initialScanPending = true;
      syncOverlay();
      if (initialScanTimer) {
        clearTimeout(initialScanTimer);
      }
      initialScanTimer = setTimeout(() => {
        initialScanTimer = undefined;
        if (initialScanPending) {
          initialScanPending = false;
          syncOverlay();
        }
      }, 180);

      scanAndObserve({ force: true });
      syncRetryAllButtons();
      syncOverlay();
      return getPageState();
    }

    function checkUrlChange() {
      if (!bilingualActive) return;
      if (window.location.href === currentUrl) return;
      currentUrl = window.location.href;
      activeRule = resolveSiteRule(
        window.location.href,
        window.location.hostname,
        subscribedRules,
      );
      injectFixStyle(activeRule?.fixStyle);
      pruneDisconnectedFailures();
      syncRetryAllButtons();
      scanAndObserve();
    }

    function startBilingual() {
      sessionId += 1;
      bilingualActive = true;
      initialScanPending = true;
      syncOverlay();
      if (initialScanTimer) {
        clearTimeout(initialScanTimer);
      }
      initialScanTimer = setTimeout(() => {
        initialScanTimer = undefined;
        if (initialScanPending) {
          initialScanPending = false;
          syncOverlay();
        }
      }, 180);

      currentUrl = window.location.href;
      activeRule = resolveSiteRule(
        window.location.href,
        window.location.hostname,
        subscribedRules,
      );
      injectFixStyle(activeRule?.fixStyle);

      intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const target = entry.target as HTMLElement;
            observedElements.delete(target);
            intersectionObserver?.unobserve(target);
            enqueueElement(target, true);
          }
          if (initialScanPending) {
            initialScanPending = false;
            if (initialScanTimer) {
              clearTimeout(initialScanTimer);
              initialScanTimer = undefined;
            }
          }
          syncOverlay();
        },
        {
          root: null,
          rootMargin: "320px 0px",
          threshold: 0.01,
        },
      );

      scanAndObserve();
      console.debug("[Nuancely] bilingual started", {
        url: currentUrl,
        rule: activeRule.id,
        matched: getPageState().matchedCount,
      });

      mutationObserver = new MutationObserver(() => {
        if (!bilingualActive) return;
        if (mutationTimer) return;
        mutationTimer = setTimeout(() => {
          mutationTimer = undefined;
          checkUrlChange();
          scanAndObserve();
        }, MUTATION_THROTTLE_MS);
      });

      if (document.body) {
        mutationObserver.observe(document.body, {
          childList: true,
          subtree: true,
        });
      }
    }

    function stopBilingual() {
      sessionId += 1;
      bilingualActive = false;
      initialScanPending = false;
      activeRule = DEFAULT_GLOBAL_RULE;
      lastScanStats = { rawHits: 0, excludedHits: 0, sameLangHits: 0 };
      pendingElements.length = 0;
      failedItems.clear();
      inFlightElements = new WeakSet();
      observedElements = new WeakMap();
      candidateTexts = new WeakMap();

      if (initialScanTimer) {
        clearTimeout(initialScanTimer);
        initialScanTimer = undefined;
      }
      if (batchTimer) {
        clearTimeout(batchTimer);
        batchTimer = undefined;
      }
      if (mutationTimer) {
        clearTimeout(mutationTimer);
        mutationTimer = undefined;
      }

      intersectionObserver?.disconnect();
      intersectionObserver = null;
      mutationObserver?.disconnect();
      mutationObserver = null;

      removeFixStyle();

      const allRoots = collectRoots(document, ui.shadowHost);
      for (const r of allRoots) {
        safeQueryAll(r, `[${TRACKED_ATTR}]`).forEach((el) => {
          restoreOriginalContent(el);
          el.removeAttribute(TRACKED_ATTR);
        });
        safeQueryAll(r, `[${HIDDEN_ORIG_ATTR}]`).forEach((el) =>
          showElementNonDestructive(el),
        );
        safeQueryAll(r, `[${BILINGUAL_ATTR}]`).forEach((node) => node.remove());
      }
      syncOverlay();
    }

    function toggleBilingual(): boolean {
      if (bilingualActive) {
        stopBilingual();
      } else {
        startBilingual();
      }
      return bilingualActive;
    }

    const handleMouseUp = (event: MouseEvent) => {
      if (!settings.enableSelectionPopover) return;
      const path = event.composedPath();
      if (path.includes(ui.shadowHost)) return;
      const target = event.target as Node | null;
      if (target instanceof Element && target.closest(`[${BILINGUAL_ATTR}]`)) {
        return;
      }

      const upPt: Point2D = { x: event.clientX, y: event.clientY };
      const downPt = pointerDownPt;
      if (mouseUpTimer) {
        clearTimeout(mouseUpTimer);
      }
      mouseUpTimer = setTimeout(() => {
        mouseUpTimer = undefined;
        const winSel = window.getSelection();
        const winText = winSel?.toString().trim() ?? "";
        const shadowSel = !winText ? getShadowSelection(path) : null;
        const activeSel = winText ? winSel : shadowSel;
        const text = activeSel?.toString().trim() ?? "";
        if (!text || text.length < 2) {
          if (state.mode === "pill") {
            hidePopover();
          }
          return;
        }

        const rects = extractSelectionRects(winSel, path);
        const anchor = pickSelectionAnchorFromRects(rects, downPt, upPt);
        const context = activeSel ? getSelectionContext(activeSel) : "";

        if (settings.selectionTriggerMode === "instant") {
          void runSelectionTranslation(text, context, anchor);
          return;
        }

        state = {
          mode: "pill",
          x: anchor.x,
          anchorTop: anchor.anchorTop,
          anchorBottom: anchor.anchorBottom,
          sourceText: text,
          context,
          loading: false,
          result: null,
        };
        syncOverlay();
      }, 12);
    };

    const handleMouseDown = (event: MouseEvent) => {
      pointerDownPt = { x: event.clientX, y: event.clientY };
      if (mouseUpTimer) {
        clearTimeout(mouseUpTimer);
        mouseUpTimer = undefined;
      }
      const path = event.composedPath();
      if (path.includes(ui.shadowHost)) return;
      if (state.mode !== "hidden") {
        hidePopover();
      }
      if (ballMenuOpen) {
        ballMenuOpen = false;
        syncOverlay();
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      lastContextPt = { x: event.clientX, y: event.clientY };
    };

    const handleScroll = (event: Event) => {
      if (state.mode !== "pill") return;
      const path = event.composedPath();
      if (path.includes(ui.shadowHost)) return;
      hidePopover();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (state.mode !== "hidden") {
        hidePopover();
      }
      if (ballMenuOpen) {
        ballMenuOpen = false;
        syncOverlay();
      }
    };

    const handleFullscreenChange = () => {
      isFullscreen = Boolean(document.fullscreenElement);
      if (isFullscreen) {
        ballMenuOpen = false;
      }
      syncOverlay();
    };

    const handleRouteChange = () => {
      checkUrlChange();
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("contextmenu", handleContextMenu);
    document.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    window.addEventListener("popstate", handleRouteChange);
    window.addEventListener("hashchange", handleRouteChange);

    const handleMessage: Parameters<
      typeof browser.runtime.onMessage.addListener
    >[0] = (message: RuntimeMessage) => {
      if (message?.type === "TOGGLE_PAGE_BILINGUAL") {
        toggleBilingual();
        return Promise.resolve(getPageState());
      }
      if (message?.type === "RESCAN_PAGE_BILINGUAL") {
        return Promise.resolve(rescanBilingual());
      }
      if (message?.type === "GET_PAGE_BILINGUAL_STATE") {
        return Promise.resolve(getPageState());
      }
      if (message?.type === "RETRY_FAILED_BILINGUAL") {
        return Promise.resolve(retryAllFailed());
      }
      if (message?.type === "SHOW_SELECTION_TRANSLATION") {
        const selection = window.getSelection();
        const anchor = pickSelectionAnchorFromRects(
          extractSelectionRects(selection),
          lastContextPt,
          lastContextPt,
        );
        const context = selection ? getSelectionContext(selection) : "";
        void runSelectionTranslation(message.payload.text, context, anchor);
        return Promise.resolve({ ok: true });
      }
      return undefined;
    };

    browser.runtime.onMessage.addListener(handleMessage);

    ctx.onInvalidated(() => {
      if (mouseUpTimer) {
        clearTimeout(mouseUpTimer);
        mouseUpTimer = undefined;
      }
      stopBilingual();
      stopWatchingSettings();
      stopWatchingRules();
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("contextmenu", handleContextMenu);
      document.removeEventListener("scroll", handleScroll, true);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      window.removeEventListener("popstate", handleRouteChange);
      window.removeEventListener("hashchange", handleRouteChange);
      browser.runtime.onMessage.removeListener(handleMessage);
      ui.remove();
    });
  },
});
