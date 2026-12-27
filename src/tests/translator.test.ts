import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBatchSystemPrompt,
  buildSystemPrompt,
  buildUserPrompt,
  fetchProviderModels,
  normalizeAnthropicEndpoint,
  normalizeApiEndpoint,
  normalizeGeminiEndpoint,
  normalizeModelsEndpoint,
  parseBatchTranslations,
  translateBatchWithProvider,
  translateWithProvider,
} from "../lib/translator.ts";
import {
  DEFAULT_SETTINGS,
  createDefaultProviders,
  isProviderConfigured,
  type NuancelySettings,
  type ProviderConfig,
} from "../lib/types.ts";

function withProvider(
  override: Partial<ProviderConfig> & { id: string },
): NuancelySettings {
  const providers = createDefaultProviders();
  const idx = providers.findIndex((p) => p.id === override.id);
  const existing = providers[idx];
  if (idx >= 0 && existing) {
    providers[idx] = { ...existing, ...override };
  } else {
    providers.push({
      name: "Custom",
      protocol: "openai",
      baseUrl: "https://example.com/v1",
      apiKey: "",
      model: "test-model",
      builtin: false,
      requiresKey: true,
      ...override,
    });
  }
  return {
    ...DEFAULT_SETTINGS,
    activeProviderId: override.id,
    providers,
  };
}

describe("endpoint normalizers", () => {
  it("normalizes OpenAI-compatible chat endpoints including bare origins like Magpie", () => {
    assert.equal(
      normalizeApiEndpoint("https://api.openai.com/v1"),
      "https://api.openai.com/v1/chat/completions",
    );
    assert.equal(
      normalizeApiEndpoint("https://api.deepseek.com/v1///"),
      "https://api.deepseek.com/v1/chat/completions",
    );
    assert.equal(
      normalizeApiEndpoint("http://127.0.0.1:3425"),
      "http://127.0.0.1:3425/v1/chat/completions",
    );
    assert.equal(
      normalizeApiEndpoint("http://127.0.0.1:3425/v1"),
      "http://127.0.0.1:3425/v1/chat/completions",
    );
    const full = "https://example.com/custom/v1/chat/completions";
    assert.equal(normalizeApiEndpoint(full), full);
  });

  it("normalizes Anthropic native messages endpoints", () => {
    assert.equal(
      normalizeAnthropicEndpoint("https://api.anthropic.com"),
      "https://api.anthropic.com/v1/messages",
    );
    assert.equal(
      normalizeAnthropicEndpoint("https://api.anthropic.com/v1/"),
      "https://api.anthropic.com/v1/messages",
    );
    assert.equal(
      normalizeAnthropicEndpoint("http://127.0.0.1:3425"),
      "http://127.0.0.1:3425/v1/messages",
    );
    assert.equal(
      normalizeAnthropicEndpoint("https://proxy.example/v1/messages"),
      "https://proxy.example/v1/messages",
    );
  });

  it("normalizes Gemini native generateContent endpoints", () => {
    assert.equal(
      normalizeGeminiEndpoint(
        "https://generativelanguage.googleapis.com/v1beta",
        "gemini-2.5-flash",
      ),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    assert.equal(
      normalizeGeminiEndpoint(
        "http://127.0.0.1:3425",
        "models/gemini-2.0-flash",
      ),
      "http://127.0.0.1:3425/v1beta/models/gemini-2.0-flash:generateContent",
    );
  });

  it("normalizes model listing endpoints across protocols", () => {
    assert.equal(
      normalizeModelsEndpoint("http://127.0.0.1:3425", "openai"),
      "http://127.0.0.1:3425/v1/models",
    );
    assert.equal(
      normalizeModelsEndpoint(
        "http://127.0.0.1:3425/v1/chat/completions",
        "openai",
      ),
      "http://127.0.0.1:3425/v1/models",
    );
    assert.equal(
      normalizeModelsEndpoint("https://api.anthropic.com/v1", "anthropic"),
      "https://api.anthropic.com/v1/models",
    );
    assert.equal(
      normalizeModelsEndpoint(
        "https://generativelanguage.googleapis.com/v1beta",
        "gemini",
      ),
      "https://generativelanguage.googleapis.com/v1beta/models",
    );
  });
});

describe("prompt builders", () => {
  it("includes target language, style guidance, and optional page title", () => {
    const prompt = buildSystemPrompt("zh-CN", "nuanced", "MDN Web Docs");
    assert.match(prompt, /Nuancely/);
    assert.match(prompt, /简体中文/);
    assert.match(prompt, /nuance/i);
    assert.match(prompt, /MDN Web Docs/);
  });

  it("includes surrounding context only when distinct from target text", () => {
    const withCtx = buildUserPrompt(
      "boil the ocean",
      "Let's not boil the ocean on day one.",
    );
    assert.match(withCtx, /Surrounding context/);
    assert.match(withCtx, /Let's not boil the ocean on day one\./);
    assert.match(withCtx, /Text to translate:\nboil the ocean/);

    const sameCtx = buildUserPrompt("hello world", "hello world");
    assert.equal(sameCtx, "hello world");
  });

  it("supports custom systemPrompt and stylePrompts with placeholder substitution", () => {
    const prompt = buildSystemPrompt("ja", "concise", "Rust Async Guide", {
      systemPrompt:
        "Custom translator -> {{to}} | style={{style}} | title={{title}}",
      stylePrompts: { concise: "One crisp sentence only." },
    });
    assert.equal(
      prompt,
      "Custom translator -> 日本語 | style=One crisp sentence only. | title=Rust Async Guide",
    );
  });

  it("appends target language and title fallbacks when custom prompt omits placeholders", () => {
    const prompt = buildSystemPrompt("fr", "nuanced", "Design Systems", {
      systemPrompt: "Translate faithfully with no markdown.",
    });
    assert.match(prompt, /Translate faithfully with no markdown\./);
    assert.match(prompt, /Target language: Français\./);
    assert.match(prompt, /Design Systems/);
  });

  it("preserves custom instructions and batch <<<SEG_i>>> rules in buildBatchSystemPrompt", () => {
    const prompt = buildBatchSystemPrompt("zh-CN", "academic", 4, "RFC 9110", {
      systemPrompt: "You are a systems spec translator for {{to}}. {{style}}",
      stylePrompts: { academic: "Preserve HTTP header names verbatim." },
    });
    assert.match(prompt, /systems spec translator for 简体中文/);
    assert.match(prompt, /Preserve HTTP header names verbatim\./);
    assert.match(prompt, /RFC 9110/);
    assert.match(prompt, /<<<SEG_i>>>/);
    assert.match(prompt, /4 segments/);
  });
});

describe("translateWithProvider", () => {
  it("returns local preview result when required API key is missing", async () => {
    const res = await translateWithProvider(
      { text: "Capture the nuance." },
      withProvider({ id: "openai", apiKey: "" }),
    );
    assert.equal(res.isMock, true);
    assert.equal(res.provider, "preview");
    assert.match(res.translatedText, /Capture the nuance\./);
  });

  it("calls OpenAI-compatible endpoint and returns translated content", async () => {
    let capturedUrl = "";
    let capturedAuth = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "第一天别摊子铺得太大。" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      { text: "Let's not boil the ocean on day one." },
      withProvider({
        id: "openai",
        baseUrl: "https://api.example.com/v1/",
        apiKey: "sk-test-123",
        model: "test-model",
      }),
      mockFetch,
    );

    assert.equal(capturedUrl, "https://api.example.com/v1/chat/completions");
    assert.equal(capturedAuth, "Bearer sk-test-123");
    assert.equal(res.isMock, false);
    assert.equal(res.provider, "OpenAI · test-model");
    assert.equal(res.translatedText, "第一天别摊子铺得太大。");
    assert.equal(res.error, undefined);
  });

  it("calls Anthropic native Messages API with required headers", async () => {
    let capturedUrl = "";
    let capturedKey = "";
    let capturedVersion = "";
    let capturedDirect = "";
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedKey = headers.get("x-api-key") ?? "";
      capturedVersion = headers.get("anthropic-version") ?? "";
      capturedDirect =
        headers.get("anthropic-dangerous-direct-browser-access") ?? "";
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: "别一上来就大包大揽。" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      { text: "Let's not boil the ocean." },
      withProvider({
        id: "anthropic",
        apiKey: "sk-ant-test",
        model: "claude-3-5-haiku-latest",
      }),
      mockFetch,
    );

    assert.equal(capturedUrl, "https://api.anthropic.com/v1/messages");
    assert.equal(capturedKey, "sk-ant-test");
    assert.equal(capturedVersion, "2023-06-01");
    assert.equal(capturedDirect, "true");
    assert.equal(capturedBody.max_tokens, 2048);
    assert.match(String(capturedBody.system), /Nuancely/);
    assert.equal(res.translatedText, "别一上来就大包大揽。");
    assert.equal(res.provider, "Anthropic · claude-3-5-haiku-latest");
  });

  it("calls Gemini native generateContent API and skips thought parts", async () => {
    let capturedUrl = "";
    let capturedKey = "";
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedKey = headers.get("x-goog-api-key") ?? "";
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "internal thinking...", thought: true },
                  { text: "不止译字，更知真意。" },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      { text: "Beyond words, capture the nuance." },
      withProvider({
        id: "gemini",
        apiKey: "AIza-test",
        model: "gemini-2.5-flash",
      }),
      mockFetch,
    );

    assert.equal(
      capturedUrl,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    assert.equal(capturedKey, "AIza-test");
    assert.ok(capturedBody.systemInstruction);
    assert.equal(res.translatedText, "不止译字，更知真意。");
    assert.equal(res.provider, "Gemini · gemini-2.5-flash");
  });

  it("supports Magpie default local bearer token and prompts when model is empty", async () => {
    const missingModel = await translateWithProvider(
      { text: "Hello" },
      withProvider({ id: "magpie", apiKey: "", model: "" }),
    );
    assert.equal(missingModel.isMock, false);
    assert.match(missingModel.error ?? "", /模型名称/);

    let capturedAuth = "";
    let capturedUrl = "";
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "你好" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      { text: "Hello" },
      withProvider({
        id: "magpie",
        apiKey: "",
        model: "anthropic/claude-sonnet-4",
      }),
      mockFetch,
    );
    assert.equal(capturedUrl, "http://127.0.0.1:3425/v1/chat/completions");
    assert.equal(capturedAuth, "Bearer magpie");
    assert.equal(res.isMock, false);
    assert.equal(res.translatedText, "你好");
  });

  it("supports keyless local Ollama without falling back to preview mode", async () => {
    let capturedAuth: string | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "本地译文" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      { text: "Local test" },
      withProvider({ id: "ollama", apiKey: "", model: "qwen2.5:7b" }),
      mockFetch,
    );
    assert.equal(capturedAuth, null);
    assert.equal(res.isMock, false);
    assert.equal(res.translatedText, "本地译文");
  });

  it("returns clean error message on HTTP failure", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });

    const res = await translateWithProvider(
      { text: "Hello" },
      withProvider({ id: "openai", apiKey: "bad-key" }),
      mockFetch,
    );

    assert.equal(res.translatedText, "");
    assert.match(res.error ?? "", /HTTP 401/);
    assert.match(res.error ?? "", /Invalid API key/);
  });

  it("uses payload.providerOverride instead of settings active provider", async () => {
    let capturedUrl = "";
    let capturedAuth = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "草稿连接成功" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateWithProvider(
      {
        text: "Draft test",
        providerOverride: {
          id: "custom-draft",
          name: "Draft Gateway",
          protocol: "openai",
          baseUrl: "https://draft.example.com/v1",
          apiKey: "sk-draft-override",
          model: "draft-model",
          builtin: false,
          requiresKey: true,
        },
      },
      withProvider({
        id: "openai",
        apiKey: "sk-saved-key",
        model: "gpt-4o-mini",
      }),
      mockFetch,
    );

    assert.equal(capturedUrl, "https://draft.example.com/v1/chat/completions");
    assert.equal(capturedAuth, "Bearer sk-draft-override");
    assert.equal(res.isMock, false);
    assert.equal(res.provider, "Draft Gateway · draft-model");
    assert.equal(res.translatedText, "草稿连接成功");
  });
});

describe("isProviderConfigured", () => {
  it("returns false for every untouched built-in default provider", () => {
    const defaults = createDefaultProviders();
    for (const provider of defaults) {
      assert.equal(
        isProviderConfigured(provider),
        false,
        `expected default ${provider.id} to be unconfigured`,
      );
    }
  });

  it("requires baseUrl, model, and apiKey for cloud providers", () => {
    const base: ProviderConfig = {
      id: "openai",
      name: "OpenAI",
      protocol: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4o-mini",
      builtin: true,
      requiresKey: true,
    };
    assert.equal(isProviderConfigured(base), true);
    assert.equal(isProviderConfigured({ ...base, apiKey: "   " }), false);
    assert.equal(isProviderConfigured({ ...base, baseUrl: "" }), false);
    assert.equal(isProviderConfigured({ ...base, model: "  " }), false);
  });

  it("requires baseUrl and model for local/keyless providers", () => {
    const ollama: ProviderConfig = {
      id: "ollama",
      name: "Ollama",
      protocol: "openai",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiKey: "",
      model: "",
      builtin: true,
      requiresKey: false,
    };
    const magpie: ProviderConfig = {
      id: "magpie",
      name: "Magpie",
      protocol: "openai",
      baseUrl: "http://127.0.0.1:3425/v1",
      apiKey: "magpie",
      model: "",
      builtin: true,
      requiresKey: false,
    };
    assert.equal(isProviderConfigured(ollama), false);
    assert.equal(isProviderConfigured(magpie), false);
    assert.equal(
      isProviderConfigured({ ...ollama, model: "qwen2.5:7b" }),
      true,
    );
    assert.equal(
      isProviderConfigured({ ...magpie, model: "openai/gpt-4o-mini" }),
      true,
    );
    assert.equal(
      isProviderConfigured({ ...ollama, baseUrl: "", model: "qwen2.5:7b" }),
      false,
    );
    assert.equal(
      isProviderConfigured({
        ...magpie,
        baseUrl: "",
        model: "openai/gpt-4o-mini",
      }),
      false,
    );
  });
});

describe("fetchProviderModels", () => {
  it("parses OpenAI/Magpie models list", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "openai/gpt-4o-mini" },
            { id: "anthropic/claude-sonnet-4" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const res = await fetchProviderModels(
      {
        id: "magpie",
        name: "Magpie",
        protocol: "openai",
        baseUrl: "http://127.0.0.1:3425/v1",
        apiKey: "",
        model: "",
      },
      mockFetch,
    );
    assert.deepEqual(res.models, [
      "openai/gpt-4o-mini",
      "anthropic/claude-sonnet-4",
    ]);
  });

  it("parses Gemini models list and filters generateContent support", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          models: [
            {
              name: "models/gemini-2.5-flash",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/text-embedding-004",
              supportedGenerationMethods: ["embedContent"],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const res = await fetchProviderModels(
      {
        id: "gemini",
        name: "Gemini",
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "AIza-test",
        model: "",
      },
      mockFetch,
    );
    assert.deepEqual(res.models, ["gemini-2.5-flash"]);
  });
});

describe("batch translation", () => {
  it("parses <<<SEG_i>>> delimited output in order", () => {
    const raw = [
      "<<<SEG_0>>>",
      "第一条标题",
      "",
      "<<<SEG_1>>>",
      "第二条评论内容",
      "<<<SEG_2>>>",
      "第三条",
    ].join("\n");

    assert.deepEqual(parseBatchTranslations(raw, 3), [
      "第一条标题",
      "第二条评论内容",
      "第三条",
    ]);
  });

  it("translates multiple blocks in one request and falls back per missing segment", async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      const userContent = body.messages?.[1]?.content ?? "";

      if (callCount === 1) {
        // Deliberately omit SEG_1 to verify per-item fallback
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "<<<SEG_0>>>\n标题一\n\n<<<SEG_2>>>\n标题三",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      assert.equal(userContent, "Second title");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "标题二" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await translateBatchWithProvider(
      { items: ["First title", "Second title", "Third title"] },
      withProvider({ id: "openai", apiKey: "sk-test", model: "gpt-4o-mini" }),
      mockFetch,
    );

    assert.equal(callCount, 2);
    assert.deepEqual(res.translations, ["标题一", "标题二", "标题三"]);
    assert.equal(res.isMock, false);
  });
});
