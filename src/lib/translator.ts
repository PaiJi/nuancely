import { parseExternalRulesJson, type SiteRule } from "./siteRules.ts";
import {
  DEFAULT_STYLE_PROMPTS,
  DEFAULT_SYSTEM_PROMPT,
  LANGUAGE_LABELS,
  doesProviderRequireKey,
  getActiveProvider,
  type ApiProtocol,
  type ModelsResult,
  type NuancelySettings,
  type ProviderConfig,
  type TargetLanguage,
  type TranslateBatchPayload,
  type TranslateBatchResult,
  type TranslatePayload,
  type TranslateResult,
  type TranslationStyle,
} from "./types.ts";

export interface PromptOverrides {
  systemPrompt?: string;
  stylePrompts?: Partial<Record<TranslationStyle, string>>;
}

function isBareOrigin(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.pathname === "" || parsed.pathname === "/";
  } catch {
    return false;
  }
}

export function normalizeApiEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "https://api.openai.com/v1/chat/completions";
  }
  if (trimmed.endsWith("/chat/completions")) {
    return trimmed;
  }
  if (isBareOrigin(trimmed)) {
    return `${trimmed}/v1/chat/completions`;
  }
  return `${trimmed}/chat/completions`;
}

export function normalizeAnthropicEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return "https://api.anthropic.com/v1/messages";
  }
  if (trimmed.endsWith("/messages")) {
    return trimmed;
  }
  if (trimmed.endsWith("/v1")) {
    return `${trimmed}/messages`;
  }
  return `${trimmed}/v1/messages`;
}

export function normalizeGeminiEndpoint(
  baseUrl: string,
  model: string,
): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  const cleanModel =
    model.trim().replace(/^models\//, "") || "gemini-2.5-flash";
  if (!trimmed) {
    return `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent`;
  }
  if (trimmed.includes(":generateContent")) {
    return trimmed;
  }
  if (trimmed.endsWith("/models")) {
    return `${trimmed}/${cleanModel}:generateContent`;
  }
  if (/\/v1(beta)?$/i.test(trimmed)) {
    return `${trimmed}/models/${cleanModel}:generateContent`;
  }
  return `${trimmed}/v1beta/models/${cleanModel}:generateContent`;
}

export function normalizeModelsEndpoint(
  baseUrl: string,
  protocol: ApiProtocol,
): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (protocol === "anthropic") {
    const base = trimmed.replace(/\/messages$/, "");
    if (!base) return "https://api.anthropic.com/v1/models";
    return base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
  }
  if (protocol === "gemini") {
    const base = trimmed
      .replace(/:generateContent.*$/, "")
      .replace(/\/models\/[^/]+$/, "");
    if (!base) return "https://generativelanguage.googleapis.com/v1beta/models";
    if (base.endsWith("/models")) return base;
    if (/\/v1(beta)?$/i.test(base)) return `${base}/models`;
    return `${base}/v1beta/models`;
  }
  const base = trimmed.replace(/\/chat\/completions$/, "");
  if (!base) return "https://api.openai.com/v1/models";
  if (isBareOrigin(base)) return `${base}/v1/models`;
  return `${base}/models`;
}

export function buildSystemPrompt(
  targetLang: TargetLanguage,
  style: TranslationStyle,
  pageTitle?: string,
  promptOverrides?: PromptOverrides,
): string {
  const targetName = LANGUAGE_LABELS[targetLang] ?? targetLang;
  const rawTemplate = promptOverrides?.systemPrompt?.trim()
    ? promptOverrides.systemPrompt.trim()
    : DEFAULT_SYSTEM_PROMPT;
  const customStyle = promptOverrides?.stylePrompts?.[style];
  const styleInstruction =
    typeof customStyle === "string"
      ? customStyle.trim()
      : DEFAULT_STYLE_PROMPTS[style];
  const cleanTitle = pageTitle?.trim() ?? "";

  let rendered = rawTemplate
    .replaceAll("{{to}}", targetName)
    .replaceAll("{{style}}", styleInstruction)
    .replaceAll("{{title}}", cleanTitle)
    .replace(/ {2,}/g, " ")
    .trim();

  if (!rawTemplate.includes("{{to}}")) {
    rendered = `${rendered} Target language: ${targetName}.`;
  }
  if (!rawTemplate.includes("{{title}}") && cleanTitle) {
    rendered = `${rendered} Page title for domain context: "${cleanTitle}"`;
  }
  return rendered.trim();
}

export function buildUserPrompt(text: string, context?: string): string {
  const cleanText = text.trim();
  const cleanContext = context?.trim();
  if (cleanContext && cleanContext !== cleanText) {
    return [
      `Surrounding context (for disambiguation only, do NOT translate this block unless it matches the target):`,
      cleanContext,
      ``,
      `Text to translate:`,
      cleanText,
    ].join("\n");
  }
  return cleanText;
}

export function buildBatchSystemPrompt(
  targetLang: TargetLanguage,
  style: TranslationStyle,
  count: number,
  pageTitle?: string,
  promptOverrides?: PromptOverrides,
): string {
  const base = buildSystemPrompt(targetLang, style, pageTitle, promptOverrides);
  return `${base}\n\nBatch mode: Translate each of the ${count} segments individually and preserve every marker <<<SEG_i>>> (0 through ${count - 1}) on its own line in exact order. Do NOT merge, split, skip, or reorder segments, and output ONLY the translated segments with their markers.`;
}

export function buildBatchUserPrompt(items: string[]): string {
  return items
    .map((item, idx) => `<<<SEG_${idx}>>>\n${item.trim()}`)
    .join("\n\n");
}

export function parseBatchTranslations(
  rawOutput: string,
  expectedCount: number,
): Array<string | null> {
  const result: Array<string | null> = Array.from(
    { length: expectedCount },
    () => null,
  );
  const regex = /<<<SEG_(\d+)>>>\s*([\s\S]*?)(?=<<<SEG_\d+>>>|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawOutput)) !== null) {
    const idx = Number.parseInt(match[1] ?? "", 10);
    const value = (match[2] ?? "").trim();
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < expectedCount &&
      value.length > 0
    ) {
      result[idx] = value;
    }
  }
  return result;
}

interface ApiErrorShape {
  error?: {
    message?: string;
  };
  message?: string;
}

interface OpenAIResponse extends ApiErrorShape {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}

interface AnthropicResponse extends ApiErrorShape {
  content?: Array<{
    type?: string;
    text?: string;
  }>;
}

interface GeminiResponse extends ApiErrorShape {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
  }>;
}

interface ModelsListResponse extends ApiErrorShape {
  data?: Array<{
    id?: string;
  }>;
  models?: Array<{
    name?: string;
    model?: string;
    supportedGenerationMethods?: string[];
  }>;
}

function getEffectiveApiKey(provider: ProviderConfig): string {
  const rawKey = provider.apiKey.trim();
  if (rawKey) return rawKey;
  if (provider.id === "magpie") return "magpie";
  return "";
}

async function parseErrorDetail(response: Response): Promise<string> {
  let detail = `HTTP ${response.status}`;
  try {
    const errJson = (await response.json()) as ApiErrorShape;
    const msg = errJson.error?.message || errJson.message;
    if (msg) {
      detail = `${detail}: ${msg}`;
    }
  } catch {
    // Ignore non-JSON error body
  }
  return detail;
}

function extractOpenAIText(data: OpenAIResponse): string {
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .filter((part) => typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("")
      .trim();
  }
  return "";
}

function extractAnthropicText(data: AnthropicResponse): string {
  if (!Array.isArray(data.content)) return "";
  return data.content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("")
    .trim();
}

function extractGeminiText(data: GeminiResponse): string {
  const parts = data.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .filter((part) => !part.thought && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

async function executePromptWithProvider(
  systemPrompt: string,
  userPrompt: string,
  provider: ProviderConfig,
  fetchImpl: typeof fetch,
  maxTokens = 2048,
): Promise<{ text: string; providerLabel: string; error?: string }> {
  const effectiveKey = getEffectiveApiKey(provider);
  const model = provider.model.trim();
  const providerLabel = `${provider.name} · ${model}`;

  let endpoint = "";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  let body: Record<string, unknown> = {};

  if (provider.protocol === "anthropic") {
    endpoint = normalizeAnthropicEndpoint(provider.baseUrl);
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (effectiveKey) {
      headers["x-api-key"] = effectiveKey;
    }
    body = {
      model,
      max_tokens: maxTokens,
      temperature: 0.3,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    };
  } else if (provider.protocol === "gemini") {
    endpoint = normalizeGeminiEndpoint(provider.baseUrl, model);
    if (effectiveKey) {
      headers["x-goog-api-key"] = effectiveKey;
    }
    body = {
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.3,
      },
    };
  } else {
    endpoint = normalizeApiEndpoint(provider.baseUrl);
    if (effectiveKey) {
      headers.Authorization = `Bearer ${effectiveKey}`;
    }
    body = {
      model,
      temperature: 0.3,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    };
  }

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      return {
        text: "",
        providerLabel,
        error: await parseErrorDetail(response),
      };
    }

    const rawData = (await response.json()) as unknown;
    let text = "";

    if (provider.protocol === "anthropic") {
      text = extractAnthropicText(rawData as AnthropicResponse);
    } else if (provider.protocol === "gemini") {
      text = extractGeminiText(rawData as GeminiResponse);
    } else {
      text = extractOpenAIText(rawData as OpenAIResponse);
    }

    if (!text) {
      return {
        text: "",
        providerLabel,
        error: "模型返回了空译文，请检查模型名称与接口协议。",
      };
    }

    return { text, providerLabel };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      text: "",
      providerLabel,
      error: `网络请求失败：${message}`,
    };
  }
}

export async function translateWithProvider(
  payload: TranslatePayload,
  settings: NuancelySettings,
  fetchImpl: typeof fetch = fetch,
): Promise<TranslateResult> {
  const text = payload.text.trim();
  if (!text) {
    return {
      translatedText: "",
      provider: "none",
      isMock: false,
    };
  }

  const provider = payload.providerOverride ?? getActiveProvider(settings);
  const targetLang = payload.targetLang ?? settings.targetLang;
  const style = payload.style ?? settings.translationStyle;
  const effectiveKey = getEffectiveApiKey(provider);

  if (doesProviderRequireKey(provider) && !effectiveKey) {
    return {
      translatedText: `[知意预览 · 未配置 API Key] ${text}`,
      provider: "preview",
      isMock: true,
    };
  }

  if (!provider.model.trim()) {
    return {
      translatedText: "",
      provider: provider.name,
      isMock: false,
      error: `请先在设置中为 ${provider.name} 选择或填写模型名称（可点「获取模型」拉取列表）。`,
    };
  }

  const systemPrompt = buildSystemPrompt(targetLang, style, payload.pageTitle, {
    systemPrompt: payload.systemPrompt ?? settings.systemPrompt,
    stylePrompts: payload.stylePrompts ?? settings.stylePrompts,
  });
  const userPrompt = buildUserPrompt(text, payload.context);
  const res = await executePromptWithProvider(
    systemPrompt,
    userPrompt,
    provider,
    fetchImpl,
  );

  if (res.error) {
    return {
      translatedText: "",
      provider: res.providerLabel,
      isMock: false,
      error: res.error,
    };
  }

  return {
    translatedText: res.text,
    provider: res.providerLabel,
    isMock: false,
  };
}

export async function translateBatchWithProvider(
  payload: TranslateBatchPayload,
  settings: NuancelySettings,
  fetchImpl: typeof fetch = fetch,
): Promise<TranslateBatchResult> {
  const items = payload.items.map((item) => item.trim());
  if (items.length === 0) {
    return { translations: [], provider: "none", isMock: false };
  }

  if (items.length === 1) {
    const single = await translateWithProvider(
      {
        text: items[0] ?? "",
        pageTitle: payload.pageTitle,
        targetLang: payload.targetLang,
        style: payload.style,
        systemPrompt: settings.systemPrompt,
        stylePrompts: settings.stylePrompts,
      },
      settings,
      fetchImpl,
    );
    return {
      translations: single.error ? [""] : [single.translatedText],
      provider: single.provider,
      isMock: single.isMock,
      error: single.error,
    };
  }

  const provider = getActiveProvider(settings);
  const targetLang = payload.targetLang ?? settings.targetLang;
  const style = payload.style ?? settings.translationStyle;
  const effectiveKey = getEffectiveApiKey(provider);

  if (doesProviderRequireKey(provider) && !effectiveKey) {
    return {
      translations: items.map((t) => `[知意预览 · 未配置 API Key] ${t}`),
      provider: "preview",
      isMock: true,
    };
  }

  if (!provider.model.trim()) {
    return {
      translations: [],
      provider: provider.name,
      isMock: false,
      error: `请先在设置中为 ${provider.name} 选择或填写模型名称（可点「获取模型」拉取列表）。`,
    };
  }

  const systemPrompt = buildBatchSystemPrompt(
    targetLang,
    style,
    items.length,
    payload.pageTitle,
    {
      systemPrompt: settings.systemPrompt,
      stylePrompts: settings.stylePrompts,
    },
  );
  const userPrompt = buildBatchUserPrompt(items);
  const batchRes = await executePromptWithProvider(
    systemPrompt,
    userPrompt,
    provider,
    fetchImpl,
    4096,
  );

  if (batchRes.error) {
    return {
      translations: [],
      provider: batchRes.providerLabel,
      isMock: false,
      error: batchRes.error,
    };
  }

  const parsed = parseBatchTranslations(batchRes.text, items.length);
  const missingIndices: number[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    if (!parsed[i]) {
      missingIndices.push(i);
    }
  }

  if (missingIndices.length > 0) {
    await Promise.all(
      missingIndices.map(async (idx) => {
        const single = await translateWithProvider(
          {
            text: items[idx] ?? "",
            pageTitle: payload.pageTitle,
            targetLang,
            style,
            systemPrompt: settings.systemPrompt,
            stylePrompts: settings.stylePrompts,
          },
          settings,
          fetchImpl,
        );
        if (!single.error && single.translatedText) {
          parsed[idx] = single.translatedText;
        }
      }),
    );
  }

  return {
    translations: parsed.map((val) => val ?? ""),
    provider: batchRes.providerLabel,
    isMock: false,
  };
}

export async function fetchProviderModels(
  provider: ProviderConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelsResult> {
  const effectiveKey = getEffectiveApiKey(provider);
  const endpoint = normalizeModelsEndpoint(provider.baseUrl, provider.protocol);
  const headers: Record<string, string> = {};

  if (provider.protocol === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (effectiveKey) {
      headers["x-api-key"] = effectiveKey;
    }
  } else if (provider.protocol === "gemini") {
    if (effectiveKey) {
      headers["x-goog-api-key"] = effectiveKey;
    }
  } else if (effectiveKey) {
    headers.Authorization = `Bearer ${effectiveKey}`;
  }

  try {
    const response = await fetchImpl(endpoint, {
      method: "GET",
      headers,
    });

    if (!response.ok) {
      return {
        models: [],
        error: await parseErrorDetail(response),
      };
    }

    const data = (await response.json()) as ModelsListResponse;
    const seen = new Set<string>();
    const models: string[] = [];

    if (Array.isArray(data.data)) {
      for (const item of data.data) {
        const id = typeof item.id === "string" ? item.id.trim() : "";
        if (id && !seen.has(id)) {
          seen.add(id);
          models.push(id);
        }
      }
    } else if (Array.isArray(data.models)) {
      for (const item of data.models) {
        if (
          Array.isArray(item.supportedGenerationMethods) &&
          !item.supportedGenerationMethods.includes("generateContent")
        ) {
          continue;
        }
        const rawName =
          typeof item.name === "string"
            ? item.name
            : typeof item.model === "string"
              ? item.model
              : "";
        const id = rawName.trim().replace(/^models\//, "");
        if (id && !seen.has(id)) {
          seen.add(id);
          models.push(id);
        }
      }
    }

    if (models.length === 0) {
      return {
        models: [],
        error: "接口未返回可用模型列表，请手动输入模型名称。",
      };
    }

    return { models };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      models: [],
      error: `获取模型失败：${message}`,
    };
  }
}

export async function fetchExternalSiteRules(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ rules: SiteRule[]; error?: string }> {
  const cleanUrl = url.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return {
      rules: [],
      error: "请输入以 http:// 或 https:// 开头的规则订阅地址。",
    };
  }

  try {
    const response = await fetchImpl(cleanUrl, { method: "GET" });
    if (!response.ok) {
      return {
        rules: [],
        error: `订阅请求失败：HTTP ${response.status}`,
      };
    }
    const json = (await response.json()) as unknown;
    const rules = parseExternalRulesJson(json);
    if (rules.length === 0) {
      return {
        rules: [],
        error: "未解析到有效的站点规则（支持 kiss-rules 与 Immersive 格式）。",
      };
    }
    return { rules };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      rules: [],
      error: `同步失败：${message}`,
    };
  }
}
