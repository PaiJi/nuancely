import type { TargetLanguage } from "./types.ts";

export const DEFAULT_RULES_SUBSCRIPTION_URL =
  "https://fishjar.github.io/kiss-rules/kiss-rules_v2.json";

export interface SiteRule {
  id?: string;
  patterns: string[];
  rootsSelector?: string;
  selector?: string;
  excludeSelector?: string;
  stripSelector?: string;
  injectInsideSelector?: string;
  fixStyle?: string;
}

export interface ResolvedSiteRule {
  id: string;
  rootsSelector?: string;
  selector: string;
  excludeSelector: string;
  stripSelector?: string;
  injectInsideSelector?: string;
  fixStyle?: string;
}

export interface SubscribedRulesState {
  url: string;
  rules: SiteRule[];
  updatedAt: number;
}

export const GLOBAL_BASE_EXCLUDE_SELECTOR =
  'script, style, noscript, pre, svg, canvas, math, textarea, input, select, button, nav, footer, aside, menu, [contenteditable="true"], [aria-hidden="true"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="toolbar"], [role="menubar"], [role="menu"], [role="tablist"], [role="navigation"]';

export const DEFAULT_GLOBAL_RULE: ResolvedSiteRule = {
  id: "default",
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

function sanitizeKissSelectorList(raw: string): string {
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

  const cleaned: string[] = [];
  for (const part of parts) {
    let token = part.trim();
    if (!token || token.startsWith("-")) continue;
    if (token.startsWith("+")) {
      token = token.slice(1).trim();
    }
    if (token) {
      cleaned.push(token);
    }
  }

  return cleaned.join(", ");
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
      const excludeSelector =
        typeof obj.ignoreSelector === "string"
          ? sanitizeKissSelectorList(obj.ignoreSelector)
          : "";
      const fixStyle =
        typeof obj.fixStyle === "string" && obj.fixStyle.trim()
          ? obj.fixStyle.trim()
          : typeof obj.injectCss === "string" && obj.injectCss.trim()
            ? obj.injectCss.trim()
            : "";

      if (
        patterns.length === 0 ||
        (!selector && !rootsSelector && !excludeSelector && !fixStyle)
      ) {
        continue;
      }

      const rule: SiteRule = { patterns };
      if (selector) {
        rule.selector = selector;
      }
      if (rootsSelector) {
        rule.rootsSelector = rootsSelector;
      }
      if (excludeSelector) {
        rule.excludeSelector = excludeSelector;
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

function finalizeRule(rule: SiteRule, fallbackId: string): ResolvedSiteRule {
  const mergedExclude = rule.excludeSelector?.trim()
    ? `${GLOBAL_BASE_EXCLUDE_SELECTOR}, ${rule.excludeSelector.trim()}`
    : GLOBAL_BASE_EXCLUDE_SELECTOR;

  return {
    id: rule.id?.trim() || fallbackId,
    rootsSelector: rule.rootsSelector,
    selector: rule.selector?.trim() || DEFAULT_GLOBAL_RULE.selector,
    excludeSelector: mergedExclude,
    stripSelector: rule.stripSelector,
    injectInsideSelector: rule.injectInsideSelector,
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
  if (targetLang === "zh-CN") {
    const letters = clean.match(/\p{L}/gu) ?? [];
    if (letters.length === 0) return false;
    const han = clean.match(/\p{Script=Han}/gu) ?? [];
    if (letters.length < 4) {
      return han.length === letters.length;
    }
    if (han.length / letters.length > 0.72) {
      return true;
    }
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
