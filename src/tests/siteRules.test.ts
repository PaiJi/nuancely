import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_GLOBAL_RULE,
  isTranslatableText,
  matchUrlPattern,
  parseExternalRulesJson,
  resolveSiteRule,
} from "../lib/siteRules.ts";
import {
  isHostHiddenForFloatingBall,
  normalizeBlacklistHost,
} from "../lib/types.ts";

describe("site rules matching", () => {
  it("falls back to DEFAULT_GLOBAL_RULE on all websites when no rules are subscribed", () => {
    for (const [url, host] of [
      ["https://x.com/home", "x.com"],
      ["https://www.reddit.com/r/programming/", "www.reddit.com"],
      ["https://blog.example.com/post", "blog.example.com"],
    ] as const) {
      const rule = resolveSiteRule(url, host);
      assert.equal(rule.id, "default");
      assert.equal(rule.selector, DEFAULT_GLOBAL_RULE.selector);
    }
    assert.match(DEFAULT_GLOBAL_RULE.selector, /\[slot="title"\]/);
    assert.match(DEFAULT_GLOBAL_RULE.selector, /\bp\b/);
  });

  it("matches subscribed kiss-rules entries, derives readable IDs, and merges base excludes", () => {
    const subscribed = parseExternalRulesJson([
      {
        pattern: "://twitter.com/, https://x.com/",
        selector: ".text-body[dir='auto']:not(.block), .text-lead",
        ignoreSelector: ".sr-only",
      },
      {
        pattern: "://news.ycombinator.com/",
        selector: ".titleline, .commtext",
        ignoreSelector: ".reply",
      },
    ]);

    const x = resolveSiteRule("https://x.com/home", "x.com", subscribed);
    assert.equal(x.id, "x.com");
    assert.match(x.selector, /\.text-body\[dir='auto'\]:not\(\.block\)/);
    assert.match(x.excludeSelector, /script/);
    assert.match(x.excludeSelector, /\.sr-only/);

    const hn = resolveSiteRule(
      "https://news.ycombinator.com/item?id=123",
      "news.ycombinator.com",
      subscribed,
    );
    assert.equal(hn.id, "news.ycombinator.com");
    assert.match(hn.excludeSelector, /\.reply/);
  });

  it("matches domain and wildcard URL patterns", () => {
    assert.equal(
      matchUrlPattern(
        "https://docs.example.org/guide",
        "docs.example.org",
        "example.org",
      ),
      true,
    );
    assert.equal(
      matchUrlPattern(
        "https://example.org/guide",
        "example.org",
        "*.example.org",
      ),
      true,
    );
    assert.equal(matchUrlPattern("https://foo.com/bar", "foo.com", "*"), false);
    assert.equal(
      matchUrlPattern(
        "https://sub.site.io/blog/123",
        "sub.site.io",
        "https://*.site.io/blog/*",
      ),
      true,
    );
  });
});

describe("parseExternalRulesJson", () => {
  it("parses kiss-rules_v2.json format and ignores wildcard/disable-only entries", () => {
    const raw = [
      { pattern: "*", selector: "" },
      { pattern: "disabled.example.com", selector: "" },
      {
        pattern: "ficsit.app, docs.ficsit.app",
        rootsSelector: "main",
        selector: "p, h1, h2",
        ignoreSelector: ".sidebar",
        fixStyle: ".clamp { max-height: none; }",
      },
    ];

    const parsed = parseExternalRulesJson(raw);
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0]?.patterns, ["ficsit.app", "docs.ficsit.app"]);
    assert.equal(parsed[0]?.rootsSelector, "main");
    assert.equal(parsed[0]?.selector, "p, h1, h2");
    assert.equal(parsed[0]?.excludeSelector, ".sidebar");
    assert.equal(parsed[0]?.fixStyle, ".clamp { max-height: none; }");
  });

  it("parses Immersive Translate-style rule objects", () => {
    const raw = {
      rules: [
        {
          id: "medium-custom",
          matches: ["medium.com", "*.medium.com"],
          selectors: ["article h1", "article p"],
          excludeSelectors: ["nav", "footer"],
          globalStyles: {
            "article p": "line-height: 1.7;",
          },
        },
      ],
    };

    const parsed = parseExternalRulesJson(raw);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.id, "medium-custom");
    assert.equal(parsed[0]?.selector, "article h1, article p");
    assert.equal(parsed[0]?.excludeSelector, "nav, footer");
    assert.equal(parsed[0]?.fixStyle, "article p { line-height: 1.7; }");
  });

  it("sanitizes KISS +/- selector modifiers, maps injectCss, and keeps selector-less overrides", () => {
    const raw = [
      { pattern: "disabled.example.com", selector: "" },
      {
        pattern: "store.steampowered.com",
        ignoreSelector: "+ .time, +#footer, -button, p.pinned+p",
        injectCss: ".clamp { max-height: none; }",
      },
      {
        pattern: "liveuamap.com",
        rootsSelector: ".title",
      },
      {
        pattern: "://www.youtube.com/live_chat",
        rootsSelector: "div#items",
        selector: "span.yt-live-chat-text-message-renderer",
        autoScan: "false",
      },
      {
        pattern: "://m.youtube.com/",
        ignoreSelector: "-button",
      },
      {
        pattern: "://www.youtube.com/",
        rootsSelector:
          "ytd-page-manager, yt-lockup-view-model, ytm-shorts-lockup-view-model",
        ignoreSelector: "aside, button, #player, #sort-menu",
        blockSelector: "yt-lockup-view-model, ytd-post-renderer",
        selectStyle: "-webkit-line-clamp: unset; max-height: none;",
        parentStyle: "height: auto;",
        grandStyle: "max-height: none;",
      },
    ];

    const parsed = parseExternalRulesJson(raw);
    assert.equal(parsed.length, 5);
    assert.equal(parsed[0]?.excludeSelector, ".time, #footer, p.pinned+p");
    assert.deepEqual(parsed[0]?.excludeRemove, ["button"]);
    assert.equal(parsed[0]?.fixStyle, ".clamp { max-height: none; }");
    assert.equal(parsed[0]?.selector, undefined);
    assert.equal(parsed[1]?.rootsSelector, ".title");

    const steam = resolveSiteRule(
      "https://store.steampowered.com/app/123",
      "store.steampowered.com",
      parsed,
    );
    assert.equal(steam.id, "store.steampowered.com");
    assert.equal(steam.autoScan, true);
    assert.equal(steam.selector, DEFAULT_GLOBAL_RULE.selector);
    assert.doesNotMatch(steam.excludeSelector, /\bbutton\b/);
    assert.match(steam.excludeSelector, /\.time, #footer, p\.pinned\+p$/);
    assert.equal(steam.fixStyle, ".clamp { max-height: none; }");

    const mYt = resolveSiteRule(
      "https://m.youtube.com/watch?v=123",
      "m.youtube.com",
      parsed,
    );
    assert.equal(mYt.id, "m.youtube.com");
    assert.equal(mYt.autoScan, true);
    assert.doesNotMatch(mYt.excludeSelector, /\bbutton\b/);

    const yt = resolveSiteRule(
      "https://www.youtube.com/watch?v=123",
      "www.youtube.com",
      parsed,
    );
    assert.equal(yt.id, "www.youtube.com");
    assert.equal(yt.autoScan, true);
    assert.equal(
      yt.rootsSelector,
      "ytd-page-manager, yt-lockup-view-model, ytm-shorts-lockup-view-model",
    );
    assert.equal(yt.blockSelector, "yt-lockup-view-model, ytd-post-renderer");
    assert.equal(
      yt.selectStyle,
      "-webkit-line-clamp: unset; max-height: none;",
    );
    assert.equal(yt.parentStyle, "height: auto;");
    assert.equal(yt.grandStyle, "max-height: none;");

    const ytLive = resolveSiteRule(
      "https://www.youtube.com/live_chat?v=123",
      "www.youtube.com",
      parsed,
    );
    assert.equal(ytLive.autoScan, false);
    assert.equal(ytLive.selector, "span.yt-live-chat-text-message-renderer");
  });

  it("resolves subscribed rules cleanly and falls back to default", () => {
    const subscribed = parseExternalRulesJson([
      { pattern: "example.com", selector: ".override" },
      { pattern: "lobste.rs", selector: ".link a, .comment_text" },
    ]);

    const example = resolveSiteRule(
      "https://www.example.com/",
      "www.example.com",
      subscribed,
    );
    assert.equal(example.id, "example.com");
    assert.equal(example.selector, ".override");

    const lobsters = resolveSiteRule(
      "https://lobste.rs/",
      "lobste.rs",
      subscribed,
    );
    assert.equal(lobsters.id, "lobste.rs");
    assert.equal(lobsters.selector, ".link a, .comment_text");

    const other = resolveSiteRule(
      "https://unmatched.test/",
      "unmatched.test",
      subscribed,
    );
    assert.equal(other.id, "default");
  });
});

describe("isTranslatableText", () => {
  it("allows short titles and filters noise or same-language Chinese", () => {
    assert.equal(isTranslatableText("Help with Docker", "zh-CN", true), true);
    assert.equal(isTranslatableText("Ask HN", "zh-CN", true), true);
    assert.equal(isTranslatableText("AI", "zh-CN", true), true);
    assert.equal(isTranslatableText("1,234", "zh-CN", true), false);
    assert.equal(isTranslatableText("9,981浏览", "zh-CN", true), false);
    assert.equal(isTranslatableText("查看引用", "zh-CN", true), false);
    assert.equal(isTranslatableText("相关", "zh-CN", true), false);
    assert.equal(
      isTranslatableText("https://example.com/foo", "zh-CN", true),
      false,
    );
    assert.equal(isTranslatableText("@username", "zh-CN", true), false);
    assert.equal(isTranslatableText("r/AppleWatch", "zh-CN", true), false);
    assert.equal(isTranslatableText("/r/homelab", "zh-CN", true), false);
    assert.equal(isTranslatableText("u/spez", "zh-CN", true), false);
    assert.match(DEFAULT_GLOBAL_RULE.excludeSelector, /\bmenu\b/);
    assert.equal(
      isTranslatableText("这是一段纯中文的评论内容", "zh-CN", true),
      false,
    );
    assert.equal(
      isTranslatableText("这是一段纯中文的评论内容", "en", true),
      true,
    );
    assert.equal(
      isTranslatableText("これは日本語のテストです", "ja", true),
      false,
    );
    assert.equal(
      isTranslatableText("이것은 한국어 댓글입니다", "ko", true),
      false,
    );
  });
});

describe("floating ball blacklist helpers", () => {
  it("normalizes exact hosts, pasted URLs, ports, and wildcard patterns", () => {
    assert.equal(
      normalizeBlacklistHost("https://www.Example.com:8443/path?a=1"),
      "www.example.com",
    );
    assert.equal(normalizeBlacklistHost("*.Example.COM/foo"), "*.example.com");
    assert.equal(normalizeBlacklistHost("docs.site.io:3000"), "docs.site.io");
    assert.equal(normalizeBlacklistHost("   "), "");
    assert.equal(normalizeBlacklistHost("not a host"), "");
  });

  it("matches exact and wildcard hidden hosts", () => {
    const list = ["x.com", "*.example.org"];
    assert.equal(isHostHiddenForFloatingBall("x.com", list), true);
    assert.equal(isHostHiddenForFloatingBall("mobile.x.com", list), false);
    assert.equal(isHostHiddenForFloatingBall("example.org", list), true);
    assert.equal(isHostHiddenForFloatingBall("sub.example.org", list), true);
    assert.equal(isHostHiddenForFloatingBall("other.org", list), false);
  });
});
