import type { TargetLanguage } from "./types.ts";

export const DEFAULT_RULES_SUBSCRIPTION_URL =
  "https://fishjar.github.io/kiss-rules/kiss-rules_v2.json";

export interface SiteRule {
  id?: string;
  patterns: string[];
  autoScan?: boolean;
  rootsSelector?: string;
  selector?: string;
  blockSelector?: string;
  excludeSelector?: string;
  excludeRemove?: string[];
  stripSelector?: string;
  injectInsideSelector?: string;
  selectStyle?: string;
  parentStyle?: string;
  grandStyle?: string;
  fixStyle?: string;
}

export interface ResolvedSiteRule {
  id: string;
  autoScan: boolean;
  rootsSelector?: string;
  selector: string;
  blockSelector?: string;
  excludeSelector: string;
  stripSelector?: string;
  injectInsideSelector?: string;
  selectStyle?: string;
  parentStyle?: string;
  grandStyle?: string;
  fixStyle?: string;
}

export const RULES_SCHEMA_VERSION = 2;

export interface SubscribedRulesState {
  url: string;
  rules: SiteRule[];
  updatedAt: number;
  version?: number;
}

export const GLOBAL_BASE_EXCLUDE_SELECTOR =
  'script, style, noscript, template, iframe, head, title, meta, link, option, optgroup, pre, svg, canvas, math, textarea, input, select, button, nav, footer, aside, menu, [translate="no"], .notranslate, [contenteditable="true"], [aria-hidden="true"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="toolbar"], [role="menubar"], [role="menu"], [role="tablist"], [role="navigation"]';

export const DEFAULT_GLOBAL_RULE: ResolvedSiteRule = {
  id: "default",
  autoScan: true,
  selector:
    'p, h1, h2, h3, h4, h5, h6, li, blockquote, dd, dt, figcaption, td, th, [slot="title"]',
  excludeSelector: GLOBAL_BASE_EXCLUDE_SELECTOR,
};

function escapeRegexExceptStar(str: string): string {
  return str.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
}

function matchSinglePattern(
  url: string,
  hostname: string,
  pattern: string,
): boolean {
  const pat = pattern.trim().toLowerCase();
  if (!pat || pat === "*") return false;
  const host = hostname.toLowerCase();

  if (pat.startsWith("*.")) {
    const domain = pat.slice(2);
    return host === domain || host.endsWith(`.${domain}`);
  }

  if (!/[/*:]/.test(pat)) {
    return host === pat || host.endsWith(`.${pat}`);
  }

  try {
    const regex = new RegExp(escapeRegexExceptStar(pat), "i");
    return regex.test(url);
  } catch {
    return false;
  }
}

export function matchUrlPattern(
  url: string,
  hostname: string,
  rawPattern: string,
): boolean {
  return rawPattern
    .split(",")
    .some((part) => matchSinglePattern(url, hostname, part));
}

function normalizePatterns(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(",");
  return list
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter((s) => s.length > 0 && s !== "*");
}

function splitSelectorList(raw: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      buf += ch;
      if (ch === "\\" && i + 1 < raw.length) {
        buf += raw[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
    } else if (ch === "[") {
      bracketDepth += 1;
      buf += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      buf += ch;
    } else if (ch === "(") {
      parenDepth += 1;
      buf += ch;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      buf += ch;
    } else if (ch === "," && bracketDepth === 0 && parenDepth === 0) {
      parts.push(buf);
      buf = "";
    } else {
      buf += ch;
    }
  }
  parts.push(buf);
  return parts;
}

function parseKissSelectorModifiers(raw: string): {
  add: string;
  remove: string[];
} {
  const added: string[] = [];
  const removed: string[] = [];
  for (const part of splitSelectorList(raw)) {
    let token = part.trim();
    if (!token) continue;
    if (token.startsWith("-")) {
      const rem = token.slice(1).trim();
      if (rem) removed.push(rem);
      continue;
    }
    if (token.startsWith("+")) {
      token = token.slice(1).trim();
    }
    if (token) {
      added.push(token);
    }
  }
  return { add: added.join(", "), remove: removed };
}

function sanitizeKissSelectorList(raw: string): string {
  return parseKissSelectorModifiers(raw).add;
}

function parseAutoScanFlag(raw: unknown): boolean | undefined {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const norm = raw.trim().toLowerCase();
    if (norm === "false") return false;
    if (norm === "true") return true;
  }
  return undefined;
}

function cleanStyleString(raw: unknown): string {
  return typeof raw === "string" && raw.trim() ? raw.trim() : "";
}

export function parseExternalRulesJson(raw: unknown): SiteRule[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { rules?: unknown }).rules)
      ? (raw as { rules: unknown[] }).rules
      : [];

  const parsed: SiteRule[] = [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;

    // KISS Translator (kiss-rules_v2.json) format
    if (typeof obj.pattern === "string") {
      const patterns = normalizePatterns(obj.pattern);
      const selector =
        typeof obj.selector === "string"
          ? sanitizeKissSelectorList(obj.selector)
          : "";
      const rootsSelector =
        typeof obj.rootsSelector === "string"
          ? sanitizeKissSelectorList(obj.rootsSelector)
          : "";
      const blockSelector =
        typeof obj.blockSelector === "string"
          ? sanitizeKissSelectorList(obj.blockSelector)
          : "";
      const parsedIgnore =
        typeof obj.ignoreSelector === "string"
          ? parseKissSelectorModifiers(obj.ignoreSelector)
          : { add: "", remove: [] };
      const excludeSelector = parsedIgnore.add;
      const excludeRemove = parsedIgnore.remove;
      const autoScan = parseAutoScanFlag(obj.autoScan);
      const selectStyle = cleanStyleString(obj.selectStyle);
      const parentStyle = cleanStyleString(obj.parentStyle);
      const grandStyle = cleanStyleString(obj.grandStyle);
      const fixStyle =
        cleanStyleString(obj.fixStyle) || cleanStyleString(obj.injectCss);

      if (
        patterns.length === 0 ||
        (!selector &&
          !rootsSelector &&
          !blockSelector &&
          !excludeSelector &&
          excludeRemove.length === 0 &&
          !selectStyle &&
          !parentStyle &&
          !grandStyle &&
          !fixStyle &&
          autoScan === undefined)
      ) {
        continue;
      }

      const rule: SiteRule = { patterns };
      if (autoScan !== undefined) {
        rule.autoScan = autoScan;
      }
      if (selector) {
        rule.selector = selector;
      }
      if (rootsSelector) {
        rule.rootsSelector = rootsSelector;
      }
      if (blockSelector) {
        rule.blockSelector = blockSelector;
      }
      if (excludeSelector) {
        rule.excludeSelector = excludeSelector;
      }
      if (excludeRemove.length > 0) {
        rule.excludeRemove = excludeRemove;
      }
      if (selectStyle) {
        rule.selectStyle = selectStyle;
      }
      if (parentStyle) {
        rule.parentStyle = parentStyle;
      }
      if (grandStyle) {
        rule.grandStyle = grandStyle;
      }
      if (fixStyle) {
        rule.fixStyle = fixStyle;
      }
      parsed.push(rule);
      continue;
    }

    // Immersive Translate-style format ({ matches, selectors, excludeSelectors, globalStyles })
    if (Array.isArray(obj.matches)) {
      const patterns = normalizePatterns(
        obj.matches.filter((m): m is string => typeof m === "string"),
      );
      const selector = Array.isArray(obj.selectors)
        ? obj.selectors
            .filter(
              (s): s is string => typeof s === "string" && Boolean(s.trim()),
            )
            .join(", ")
        : typeof obj.selectors === "string"
          ? obj.selectors.trim()
          : "";
      if (patterns.length === 0 || !selector) continue;

      const rule: SiteRule = {
        patterns,
        autoScan: false,
        selector,
      };
      if (typeof obj.id === "string" && obj.id.trim()) {
        rule.id = obj.id.trim();
      }
      if (Array.isArray(obj.excludeSelectors)) {
        const exclude = obj.excludeSelectors
          .filter(
            (s): s is string => typeof s === "string" && Boolean(s.trim()),
          )
          .join(", ");
        if (exclude) {
          rule.excludeSelector = exclude;
        }
      }
      if (obj.globalStyles && typeof obj.globalStyles === "object") {
        const cssParts = Object.entries(
          obj.globalStyles as Record<string, unknown>,
        )
          .filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          )
          .map(([sel, css]) => `${sel} { ${css} }`);
        if (cssParts.length > 0) {
          rule.fixStyle = cssParts.join("\n");
        }
      }
      parsed.push(rule);
    }
  }

  return parsed;
}

function buildExcludeSelector(
  excludeSelector?: string,
  excludeRemove?: string[],
): string {
  let baseParts = splitSelectorList(GLOBAL_BASE_EXCLUDE_SELECTOR)
    .map((p) => p.trim())
    .filter(Boolean);

  if (excludeRemove && excludeRemove.length > 0) {
    const removeSet = new Set(excludeRemove.map((r) => r.trim().toLowerCase()));
    baseParts = baseParts.filter((p) => !removeSet.has(p.toLowerCase()));
  }

  const base = baseParts.join(", ");
  if (excludeSelector?.trim()) {
    return base ? `${base}, ${excludeSelector.trim()}` : excludeSelector.trim();
  }
  return base;
}

function finalizeRule(rule: SiteRule, fallbackId: string): ResolvedSiteRule {
  const hasExplicitSelector = Boolean(rule.selector?.trim());
  const autoScan =
    rule.autoScan !== undefined ? rule.autoScan : !hasExplicitSelector;

  return {
    id: rule.id?.trim() || fallbackId,
    autoScan,
    rootsSelector: rule.rootsSelector,
    selector: rule.selector?.trim() || DEFAULT_GLOBAL_RULE.selector,
    blockSelector: rule.blockSelector,
    excludeSelector: buildExcludeSelector(
      rule.excludeSelector,
      rule.excludeRemove,
    ),
    stripSelector: rule.stripSelector,
    injectInsideSelector: rule.injectInsideSelector,
    selectStyle: rule.selectStyle,
    parentStyle: rule.parentStyle,
    grandStyle: rule.grandStyle,
    fixStyle: rule.fixStyle,
  };
}

function deriveRuleIdFromPattern(pattern: string): string {
  const cleaned = pattern
    .trim()
    .replace(/^\*?https?:\/\//i, "")
    .replace(/^:\/\//, "")
    .replace(/^\*\./, "")
    .replace(/\/\*?$/, "");
  return cleaned || "subscribed";
}

export function resolveSiteRule(
  url: string,
  hostname: string,
  subscribedRules: readonly SiteRule[] = [],
): ResolvedSiteRule {
  for (const rule of subscribedRules) {
    const matchedPattern = rule.patterns.find((p) =>
      matchUrlPattern(url, hostname, p),
    );
    if (matchedPattern) {
      return finalizeRule(rule, deriveRuleIdFromPattern(matchedPattern));
    }
  }
  return DEFAULT_GLOBAL_RULE;
}

export function isSameTargetLanguage(
  text: string,
  targetLang: TargetLanguage,
): boolean {
  const clean = text.replace(/\s+/g, " ").trim();
  const letters = clean.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;

  if (targetLang === "zh-CN") {
    const han = clean.match(/\p{Script=Han}/gu) ?? [];
    if (letters.length < 4) {
      return han.length === letters.length;
    }
    return han.length / letters.length > 0.72;
  }

  if (targetLang === "ja") {
    const kana =
      clean.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? [];
    if (kana.length === 0) return false;
    const jpChars =
      clean.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu) ??
      [];
    return jpChars.length / letters.length > 0.65;
  }

  if (targetLang === "ko") {
    const hangul = clean.match(/\p{Script=Hangul}/gu) ?? [];
    if (letters.length < 4) {
      return hangul.length === letters.length;
    }
    return hangul.length / letters.length > 0.65;
  }

  return false;
}

export function isTranslatableText(
  text: string,
  targetLang: TargetLanguage,
  isRuleOrHeading = false,
): boolean {
  const clean = text.replace(/\s+/g, " ").trim();
  const minLen = isRuleOrHeading ? 2 : 4;
  if (clean.length < minLen) return false;
  if (!/\p{L}/u.test(clean)) return false;
  if (/^https?:\/\/\S+$/i.test(clean)) return false;
  if (/^[@#][\w.-]+$/.test(clean)) return false;
  if (/^\/?[ru]\/[\w.-]+$/i.test(clean)) return false;
  if (/^[\d.,:%+\-/$\s]+$/.test(clean)) return false;
  if (isSameTargetLanguage(clean, targetLang)) return false;

  return true;
}
