import {
  isSameTargetLanguage,
  isTranslatableText,
  type ResolvedSiteRule,
} from "./siteRules.ts";
import type { TargetLanguage } from "./types.ts";

export const HIDDEN_ORIG_ATTR = "data-nuancely-hidden";

const BASE_STRIP_ON_CLONE_SELECTOR =
  'script, style, noscript, svg, canvas, math, pre, button, input, textarea, select, [aria-hidden="true"]';

const savedInlineDisplay = new WeakMap<
  HTMLElement,
  { value: string; priority: string }
>();
const savedDirectTexts = new WeakMap<Text, string>();

export function hideElementNonDestructive(el: HTMLElement) {
  if (!savedInlineDisplay.has(el)) {
    savedInlineDisplay.set(el, {
      value: el.style.getPropertyValue("display"),
      priority: el.style.getPropertyPriority("display"),
    });
  }
  el.setAttribute(HIDDEN_ORIG_ATTR, "true");
  el.style.setProperty("display", "none", "important");
}

export function showElementNonDestructive(el: HTMLElement) {
  el.removeAttribute(HIDDEN_ORIG_ATTR);
  const prev = savedInlineDisplay.get(el);
  if (prev && prev.value) {
    el.style.setProperty("display", prev.value, prev.priority);
  } else {
    el.style.removeProperty("display");
  }
  savedInlineDisplay.delete(el);
}

export function hideOriginalInsideElement(
  el: HTMLElement,
  bilingualAttr: string,
) {
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const txt = child.nodeValue ?? "";
      if (txt.trim().length > 0) {
        if (!savedDirectTexts.has(child as Text)) {
          savedDirectTexts.set(child as Text, txt);
        }
        child.nodeValue = "";
      }
      continue;
    }
    if (child.nodeType === Node.ELEMENT_NODE) {
      const childEl = child as HTMLElement;
      if (childEl.hasAttribute(bilingualAttr)) continue;
      if (
        [
          "UL",
          "OL",
          "DL",
          "TABLE",
          "IMG",
          "SVG",
          "PICTURE",
          "VIDEO",
          "CANVAS",
        ].includes(childEl.tagName)
      ) {
        continue;
      }
      hideElementNonDestructive(childEl);
    }
  }
}

export function restoreOriginalContent(el: HTMLElement) {
  if (el.hasAttribute(HIDDEN_ORIG_ATTR)) {
    showElementNonDestructive(el);
  }
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const orig = savedDirectTexts.get(child as Text);
      if (orig !== undefined) {
        if (child.nodeValue === "") {
          child.nodeValue = orig;
        }
        savedDirectTexts.delete(child as Text);
      }
      continue;
    }
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      (child as HTMLElement).hasAttribute(HIDDEN_ORIG_ATTR)
    ) {
      showElementNonDestructive(child as HTMLElement);
    }
  }
}

export function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

export function safeClosest(el: Element, selector: string): Element | null {
  try {
    let cur: Element | null = el;
    while (cur) {
      const hit = cur.closest(selector);
      if (hit) return hit;
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function safeQueryAll(
  root: ParentNode,
  selector: string,
): HTMLElement[] {
  try {
    return Array.from(root.querySelectorAll<HTMLElement>(selector));
  } catch {
    return [];
  }
}

export function collectRoots(
  startRoot: ParentNode,
  skipHost: Element | null,
): ParentNode[] {
  const roots: ParentNode[] = [startRoot];
  const visited = new Set<ParentNode>([startRoot]);
  const stack: ParentNode[] = [startRoot];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    let elements: NodeListOf<Element>;
    try {
      elements = current.querySelectorAll("*");
    } catch {
      continue;
    }
    for (const el of elements) {
      if (skipHost && (el === skipHost || skipHost.contains(el))) continue;
      if (el.tagName === "NUANCELY-SELECTION-UI") continue;
      const sr = el.shadowRoot;
      if (sr && !visited.has(sr)) {
        visited.add(sr);
        roots.push(sr);
        stack.push(sr);
      }
    }
  }

  return roots;
}

export function isVisibleElement(el: HTMLElement): boolean {
  if (
    el.hasAttribute(HIDDEN_ORIG_ATTR) ||
    safeClosest(el, `[${HIDDEN_ORIG_ATTR}]`)
  ) {
    return true;
  }
  try {
    if (
      typeof el.checkVisibility === "function" &&
      !el.checkVisibility({ checkVisibilityCSS: true })
    ) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    if (
      style.position === "absolute" &&
      (style.clip === "rect(0px, 0px, 0px, 0px)" ||
        style.clipPath === "inset(50%)")
    ) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function hasSignificantDirectText(el: Element): boolean {
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent?.trim() ?? "";
      if (txt.length >= 4 && /\p{L}/u.test(txt)) {
        return true;
      }
    }
  }
  return false;
}

export function isHeadingOrTitle(el: Element): boolean {
  return (
    /^H[1-6]$/.test(el.tagName) ||
    el.getAttribute("role") === "heading" ||
    el.getAttribute("slot") === "title"
  );
}

export function shouldInjectInside(
  el: HTMLElement,
  rule: ResolvedSiteRule | null,
): boolean {
  if (el.hasAttribute("slot")) return true;
  if (el.parentElement?.shadowRoot) return true;
  if (
    [
      "A",
      "SPAN",
      "LABEL",
      "TD",
      "TH",
      "LI",
      "DT",
      "DD",
      "FIGCAPTION",
      "SUMMARY",
    ].includes(el.tagName)
  ) {
    return true;
  }
  if (
    rule?.injectInsideSelector &&
    safeMatches(el, rule.injectInsideSelector)
  ) {
    return true;
  }
  const parent = el.parentElement;
  if (parent) {
    try {
      const parentStyle = window.getComputedStyle(parent);
      if (
        (parentStyle.display === "flex" ||
          parentStyle.display === "inline-flex") &&
        parentStyle.flexDirection === "row"
      ) {
        return true;
      }
    } catch {
      // Ignore style read errors
    }
  }
  return false;
}

export function extractSourceText(
  el: HTMLElement,
  bilingualAttr: string,
  rule?: ResolvedSiteRule | null,
): string {
  const clone = el.cloneNode(true) as HTMLElement;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const liveChild = el.childNodes[i];
    const cloneChild = clone.childNodes[i];
    if (
      liveChild &&
      cloneChild &&
      liveChild.nodeType === Node.TEXT_NODE &&
      liveChild.nodeValue === ""
    ) {
      const saved = savedDirectTexts.get(liveChild as Text);
      if (saved !== undefined) {
        cloneChild.nodeValue = saved;
      }
    }
  }
  clone
    .querySelectorAll(`[${bilingualAttr}], ${BASE_STRIP_ON_CLONE_SELECTOR}`)
    .forEach((n) => n.remove());
  if (rule?.stripSelector) {
    safeQueryAll(clone, rule.stripSelector).forEach((n) => n.remove());
  }
  if (rule?.excludeSelector) {
    safeQueryAll(clone, rule.excludeSelector).forEach((n) => {
      if (n.tagName !== "CODE" && n.tagName !== "MARK") {
        n.remove();
      }
    });
  }
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

export interface DiscoverOptions {
  root: ParentNode;
  bilingualAttr: string;
  targetLang: TargetLanguage;
  skipHost: Element | null;
  rule: ResolvedSiteRule;
}

export interface DiscoverStats {
  rawHits: number;
  excludedHits: number;
  sameLangHits: number;
}

export interface DiscoverResult {
  items: Array<{ el: HTMLElement; text: string }>;
  stats: DiscoverStats;
}

export function discoverTranslatableElements(
  options: DiscoverOptions,
): DiscoverResult {
  const { root, bilingualAttr, targetLang, skipHost, rule } = options;
  const allRoots = collectRoots(root, skipHost);
  const stats: DiscoverStats = { rawHits: 0, excludedHits: 0, sameLangHits: 0 };

  let searchRoots: ParentNode[] = allRoots;
  if (rule.rootsSelector) {
    const matchedRoots: ParentNode[] = [];
    for (const r of allRoots) {
      matchedRoots.push(...safeQueryAll(r, rule.rootsSelector));
    }
    if (matchedRoots.length === 0) {
      return { items: [], stats };
    }
    searchRoots = matchedRoots;
  }

  const rawSet = new Set<HTMLElement>();
  for (const r of searchRoots) {
    for (const el of safeQueryAll(r, rule.selector)) {
      rawSet.add(el);
    }
  }
  stats.rawHits = rawSet.size;

  const candidateSet = new Set<HTMLElement>();
  for (const el of rawSet) {
    if (el.hasAttribute(bilingualAttr)) continue;
    if (safeClosest(el, `[${bilingualAttr}]`)) continue;
    if (skipHost && (el === skipHost || skipHost.contains(el))) continue;
    const enclosingHeader =
      el.tagName === "HEADER" ? el : safeClosest(el, "header");
    if (
      enclosingHeader &&
      !safeClosest(enclosingHeader, "article, main, section")
    ) {
      stats.excludedHits += 1;
      continue;
    }
    if (
      safeMatches(el, rule.excludeSelector) ||
      safeClosest(el, rule.excludeSelector)
    ) {
      stats.excludedHits += 1;
      continue;
    }
    if (!isVisibleElement(el)) {
      stats.excludedHits += 1;
      continue;
    }
    candidateSet.add(el);
  }

  // Deduplicate nested rule matches: prefer innermost matched element
  const isSiteSpecific = rule.id !== "default";
  const items: Array<{ el: HTMLElement; text: string }> = [];
  for (const el of candidateSet) {
    let hasChildCandidate = false;
    for (const other of candidateSet) {
      if (other !== el && el.contains(other)) {
        hasChildCandidate = true;
        break;
      }
    }
    if (hasChildCandidate && !hasSignificantDirectText(el)) {
      continue;
    }

    const text = extractSourceText(el, bilingualAttr, rule);
    if (isSameTargetLanguage(text, targetLang)) {
      stats.sameLangHits += 1;
      continue;
    }
    if (
      !isTranslatableText(
        text,
        targetLang,
        isSiteSpecific || isHeadingOrTitle(el),
      )
    ) {
      continue;
    }
    items.push({ el, text });
  }

  return { items, stats };
}
