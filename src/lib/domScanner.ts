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
const savedRuleStyles = new WeakMap<
  HTMLElement,
  Map<string, { value: string; priority: string }>
>();
const ruleStyleRefCounts = new WeakMap<HTMLElement, number>();
const styledTargetsForEl = new WeakMap<HTMLElement, HTMLElement[]>();
const activeRuleStyleTargets = new Set<HTMLElement>();

function applyCssTextToElement(target: HTMLElement, cssText: string) {
  let saved = savedRuleStyles.get(target);
  if (!saved) {
    saved = new Map();
    savedRuleStyles.set(target, saved);
  }
  for (const decl of cssText.split(";")) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx === -1) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    let val = decl.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    let priority = "";
    if (/\s*!important$/i.test(val)) {
      val = val.replace(/\s*!important$/i, "").trim();
      priority = "important";
    }
    if (!saved.has(prop)) {
      saved.set(prop, {
        value: target.style.getPropertyValue(prop),
        priority: target.style.getPropertyPriority(prop),
      });
    }
    try {
      target.style.setProperty(prop, val, priority);
    } catch {
      // Ignore invalid CSS properties
    }
  }
}

function shouldApplyRuleStyleToTarget(
  target: HTMLElement,
  cssText: string,
): boolean {
  if (!/-webkit-line-clamp\s*:/i.test(cssText)) {
    return true;
  }
  try {
    if (typeof window !== "undefined" && window.getComputedStyle) {
      const cs = window.getComputedStyle(target);
      const clamp = cs.getPropertyValue("-webkit-line-clamp").trim();
      if (clamp && clamp !== "none" && clamp !== "unset" && clamp !== "0") {
        return true;
      }
      return false;
    }
  } catch {
    // Ignore style read errors
  }
  return false;
}

export function applyRuleElementStyles(
  el: HTMLElement,
  rule: ResolvedSiteRule | null,
) {
  restoreRuleElementStyles(el);
  if (!rule) return;
  const targets: HTMLElement[] = [];
  const pairs: Array<[HTMLElement | null, string | undefined]> = [
    [el, rule.selectStyle],
    [el.parentElement, rule.parentStyle],
    [el.parentElement?.parentElement ?? null, rule.grandStyle],
  ];
  for (const [target, cssText] of pairs) {
    if (!target || !cssText?.trim()) continue;
    if (target.tagName === "BODY" || target.tagName === "HTML") continue;
    if (!shouldApplyRuleStyleToTarget(target, cssText)) continue;
    applyCssTextToElement(target, cssText);
    ruleStyleRefCounts.set(target, (ruleStyleRefCounts.get(target) ?? 0) + 1);
    activeRuleStyleTargets.add(target);
    targets.push(target);
  }
  if (targets.length > 0) {
    styledTargetsForEl.set(el, targets);
  }
}

function restoreSingleRuleStyleTarget(target: HTMLElement) {
  ruleStyleRefCounts.delete(target);
  activeRuleStyleTargets.delete(target);
  const saved = savedRuleStyles.get(target);
  if (!saved) return;
  for (const [prop, orig] of saved.entries()) {
    if (orig.value) {
      target.style.setProperty(prop, orig.value, orig.priority);
    } else {
      target.style.removeProperty(prop);
    }
  }
  savedRuleStyles.delete(target);
}

export function restoreRuleElementStyles(el: HTMLElement) {
  const targets = styledTargetsForEl.get(el);
  if (!targets) return;
  styledTargetsForEl.delete(el);
  for (const target of targets) {
    const nextCount = (ruleStyleRefCounts.get(target) ?? 1) - 1;
    if (nextCount > 0) {
      ruleStyleRefCounts.set(target, nextCount);
      continue;
    }
    restoreSingleRuleStyleTarget(target);
  }
}

export function restoreAllRuleElementStyles() {
  for (const target of Array.from(activeRuleStyleTargets)) {
    restoreSingleRuleStyleTarget(target);
  }
}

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
          "BUTTON",
          "INPUT",
          "SELECT",
          "TEXTAREA",
        ].includes(childEl.tagName) ||
        childEl.getAttribute("role") === "button"
      ) {
        continue;
      }
      hideElementNonDestructive(childEl);
    }
  }
}

export function restoreOriginalContent(el: HTMLElement) {
  restoreRuleElementStyles(el);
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

const SKIP_TEXT_PARENT_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
  "MATH",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "OPTION",
  "OPTGROUP",
  "PRE",
  "CANVAS",
  "IFRAME",
]);

const INLINE_TAGS = new Set([
  "A",
  "ABBR",
  "ACRONYM",
  "B",
  "BDI",
  "BDO",
  "BIG",
  "BR",
  "CITE",
  "CODE",
  "DATA",
  "DEL",
  "DFN",
  "EM",
  "FONT",
  "I",
  "INS",
  "KBD",
  "LABEL",
  "MARK",
  "Q",
  "RB",
  "RP",
  "RT",
  "RTC",
  "RUBY",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "TT",
  "U",
  "VAR",
  "WBR",
]);

const STRUCTURAL_BLOCK_TAGS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
  "DD",
  "DT",
  "FIGCAPTION",
  "TD",
  "TH",
  "DIV",
  "ARTICLE",
  "SECTION",
  "MAIN",
  "HEADER",
  "FOOTER",
  "ASIDE",
  "NAV",
  "UL",
  "OL",
  "DL",
  "TABLE",
  "TR",
  "FORM",
  "FIELDSET",
  "DETAILS",
  "SUMMARY",
  "ADDRESS",
  "FIGURE",
  "DIALOG",
]);

const BLOCK_DISPLAY_VALUES = new Set([
  "block",
  "flex",
  "grid",
  "list-item",
  "table",
  "table-cell",
  "table-caption",
  "table-row",
  "flow-root",
  "-webkit-box",
]);

function isBlockBoundaryElement(
  el: HTMLElement,
  blockSelector?: string,
): boolean {
  if (blockSelector && safeMatches(el, blockSelector)) {
    return true;
  }
  if (el.hasAttribute("slot")) {
    return true;
  }
  try {
    if (typeof window !== "undefined" && window.getComputedStyle) {
      const display = window.getComputedStyle(el).display;
      if (display) {
        if (BLOCK_DISPLAY_VALUES.has(display)) {
          return true;
        }
        if (
          display === "inline" ||
          display === "contents" ||
          display.startsWith("inline-") ||
          display.startsWith("ruby")
        ) {
          return false;
        }
      }
    }
  } catch {
    // Fall back to tag-based classification
  }
  if (STRUCTURAL_BLOCK_TAGS.has(el.tagName)) {
    return true;
  }
  return !INLINE_TAGS.has(el.tagName);
}

function autoScanTextBlocks(
  searchRoot: ParentNode,
  bilingualAttr: string,
  skipHost: Element | null,
  rule: ResolvedSiteRule,
  out: Set<HTMLElement>,
) {
  const ownerDoc =
    searchRoot.nodeType === Node.DOCUMENT_NODE
      ? (searchRoot as Document)
      : searchRoot.ownerDocument;
  if (!ownerDoc || typeof ownerDoc.createTreeWalker !== "function") {
    return;
  }

  const walker = ownerDoc.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const rawText = node.nodeValue;
    if (!rawText || !/\p{L}/u.test(rawText)) continue;

    const parent = node.parentElement;
    if (!parent) continue;
    if (SKIP_TEXT_PARENT_TAGS.has(parent.tagName)) continue;
    if (skipHost && (parent === skipHost || skipHost.contains(parent))) {
      continue;
    }
    if (
      parent.hasAttribute(bilingualAttr) ||
      safeClosest(parent, `[${bilingualAttr}]`)
    ) {
      continue;
    }

    let cur: HTMLElement | null = parent;
    while (cur) {
      if (cur.tagName === "BODY" || cur.tagName === "HTML") {
        cur = null;
        break;
      }
      if (cur === searchRoot) {
        break;
      }
      if (isBlockBoundaryElement(cur, rule.blockSelector)) {
        break;
      }
      const nextParent: HTMLElement | null = cur.parentElement;
      if (
        !nextParent ||
        nextParent.tagName === "BODY" ||
        nextParent.tagName === "HTML"
      ) {
        break;
      }
      cur = nextParent;
    }

    if (cur && cur.tagName !== "BODY" && cur.tagName !== "HTML") {
      out.add(cur);
    }
  }
}

export function discoverTranslatableElements(
  options: DiscoverOptions,
): DiscoverResult {
  const { root, bilingualAttr, targetLang, skipHost, rule } = options;
  const allRoots = collectRoots(root, skipHost);
  const stats: DiscoverStats = { rawHits: 0, excludedHits: 0, sameLangHits: 0 };

  let searchRoots: ParentNode[] = allRoots;
  if (rule.rootsSelector) {
    const matchedRootSet = new Set<ParentNode>();
    for (const r of allRoots) {
      for (const matched of safeQueryAll(r, rule.rootsSelector)) {
        for (const subRoot of collectRoots(matched, skipHost)) {
          matchedRootSet.add(subRoot);
        }
      }
    }
    if (matchedRootSet.size === 0) {
      return { items: [], stats };
    }
    searchRoots = Array.from(matchedRootSet);
  }

  const rawSet = new Set<HTMLElement>();
  if (rule.autoScan) {
    for (const r of searchRoots) {
      autoScanTextBlocks(r, bilingualAttr, skipHost, rule, rawSet);
    }
  } else {
    for (const r of searchRoots) {
      for (const el of safeQueryAll(r, rule.selector)) {
        rawSet.add(el);
      }
    }
  }
  stats.rawHits = rawSet.size;

  const candidateSet = new Set<HTMLElement>();
  for (const el of rawSet) {
    if (
      el.tagName === "BODY" ||
      el.tagName === "HTML" ||
      el.tagName === "HEAD"
    ) {
      continue;
    }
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

  // Deduplicate nested rule matches: prefer innermost matched element (O(N * depth))
  const hasDescendantCandidate = new Set<HTMLElement>();
  for (const el of candidateSet) {
    let ancestor = el.parentElement;
    while (ancestor) {
      if (candidateSet.has(ancestor)) {
        hasDescendantCandidate.add(ancestor);
      }
      ancestor = ancestor.parentElement;
    }
  }

  const isExplicitSiteSelector = !rule.autoScan && rule.id !== "default";
  const items: Array<{ el: HTMLElement; text: string }> = [];
  for (const el of candidateSet) {
    if (
      hasDescendantCandidate.has(el) &&
      (rule.autoScan || !hasSignificantDirectText(el))
    ) {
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
        isExplicitSiteSelector || isHeadingOrTitle(el),
      )
    ) {
      continue;
    }
    items.push({ el, text });
  }

  return { items, stats };
}
