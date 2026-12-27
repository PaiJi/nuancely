const HOOK_FLAG = "__nuancelyYtSubHookInstalled__";
const MESSAGE_SOURCE = "nuancely-yt-sub-hook";

function isTimedtextUrl(rawUrl: string): boolean {
  return rawUrl.includes("/api/timedtext");
}

function parseTimedtextMeta(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    return {
      videoId: parsed.searchParams.get("v") ?? "",
      lang: parsed.searchParams.get("lang") ?? "",
      kind: parsed.searchParams.get("kind") ?? "",
      tlang: parsed.searchParams.get("tlang") ?? "",
      url: parsed.toString(),
    };
  } catch {
    return null;
  }
}

function emitTimedtextPayload(rawUrl: string, text: string) {
  if (!text || text.trim()[0] !== "{") return;
  const meta = parseTimedtextMeta(rawUrl);
  if (!meta) return;
  try {
    const json = JSON.parse(text) as { events?: unknown[] };
    if (!Array.isArray(json?.events) || json.events.length === 0) return;
    window.postMessage(
      {
        source: MESSAGE_SOURCE,
        type: "TIMEDTEXT_TRACK",
        payload: {
          ...meta,
          events: json.events,
        },
      },
      "*",
    );
  } catch {
    // Ignore non-JSON timedtext formats
  }
}

export default defineContentScript({
  matches: ["*://www.youtube.com/*", "*://m.youtube.com/*"],
  world: "MAIN",
  runAt: "document_start",
  main() {
    const win = window as unknown as Record<string, unknown>;
    if (win[HOOK_FLAG]) return;
    win[HOOK_FLAG] = true;

    // 1. Intercept window.fetch
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await origFetch(input, init);
      try {
        const reqUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (reqUrl && isTimedtextUrl(reqUrl) && response.ok) {
          response
            .clone()
            .text()
            .then((body) => emitTimedtextPayload(reqUrl, body))
            .catch(() => {});
        }
      } catch {
        // Never disrupt YouTube's own fetch calls
      }
      return response;
    };

    // 2. Intercept XMLHttpRequest
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const xhrUrls = new WeakMap<XMLHttpRequest, string>();

    XMLHttpRequest.prototype.open = function (
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ) {
      try {
        const urlStr = typeof url === "string" ? url : url.toString();
        if (isTimedtextUrl(urlStr)) {
          xhrUrls.set(this, urlStr);
        }
      } catch {
        // Ignore
      }
      return origOpen.call(
        this,
        method,
        url,
        async ?? true,
        username ?? null,
        password ?? null,
      );
    };

    XMLHttpRequest.prototype.send = function (
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      const targetUrl = xhrUrls.get(this);
      if (targetUrl) {
        this.addEventListener("load", () => {
          try {
            if (
              this.status >= 200 &&
              this.status < 300 &&
              typeof this.responseText === "string"
            ) {
              emitTimedtextPayload(targetUrl, this.responseText);
            }
          } catch {
            // Ignore non-text responses
          }
        });
      }
      return origSend.call(this, body);
    };

    // 3. Forward YouTube SPA navigation events
    window.addEventListener("yt-navigate-finish", () => {
      window.postMessage(
        {
          source: MESSAGE_SOURCE,
          type: "YT_NAVIGATE",
          payload: { url: window.location.href },
        },
        "*",
      );
    });
  },
});
