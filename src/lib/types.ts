export type TargetLanguage = "zh-CN" | "en" | "ja" | "ko" | "fr" | "de" | "es";

export type TranslationStyle = "nuanced" | "concise" | "academic";

export type BilingualBlockStyle = "accent" | "underline";

export type PageTranslationMode = "bilingual" | "replace";

export type SubtitleDisplayMode = "bilingual" | "replace";

export type SelectionTriggerMode = "icon" | "instant";

export type FloatingBallSide = "left" | "right" | "top" | "bottom";

export type ApiProtocol = "openai" | "anthropic" | "gemini";

export const PROTOCOL_LABELS: Record<ApiProtocol, string> = {
  openai: "OpenAI 兼容",
  anthropic: "Anthropic 原生",
  gemini: "Gemini 原生",
};

export interface ProviderConfig {
  id: string;
  name: string;
  protocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  builtin?: boolean;
  requiresKey?: boolean;
}

export const BUILTIN_PROVIDER_DEFAULTS: readonly ProviderConfig[] = [
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "gpt-4o-mini",
    builtin: true,
    requiresKey: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    model: "deepseek-chat",
    builtin: true,
    requiresKey: true,
  },
  {
    id: "gemini",
    name: "Gemini",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    apiKey: "",
    model: "gemini-2.5-flash",
    builtin: true,
    requiresKey: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    apiKey: "",
    model: "claude-3-5-haiku-latest",
    builtin: true,
    requiresKey: true,
  },
  {
    id: "magpie",
    name: "Magpie",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:3425/v1",
    apiKey: "magpie",
    model: "",
    builtin: true,
    requiresKey: false,
  },
  {
    id: "ollama",
    name: "Ollama",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "",
    model: "",
    builtin: true,
    requiresKey: false,
  },
];

export function createDefaultProviders(): ProviderConfig[] {
  return BUILTIN_PROVIDER_DEFAULTS.map((p) => ({ ...p }));
}

export function isLocalEndpoint(baseUrl: string): boolean {
  const trimmed = baseUrl.trim();
  if (!trimmed) return false;
  try {
    const hostname = new URL(trimmed).hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname === "0.0.0.0" ||
      hostname.endsWith(".local")
    );
  } catch {
    return false;
  }
}

export function doesProviderRequireKey(provider: ProviderConfig): boolean {
  return provider.requiresKey !== false && !isLocalEndpoint(provider.baseUrl);
}

export function isProviderConfigured(provider: ProviderConfig): boolean {
  if (!provider.baseUrl.trim() || !provider.model.trim()) {
    return false;
  }
  if (doesProviderRequireKey(provider)) {
    return Boolean(provider.apiKey.trim());
  }
  return true;
}

export const DEFAULT_SYSTEM_PROMPT =
  "You are Nuancely (知意), a context-aware expert translator. Translate the user's text into {{to}}. {{style}} Output ONLY the translated text without explanations, quotes, or extra commentary.";

export const DEFAULT_STYLE_PROMPTS: Record<TranslationStyle, string> = {
  nuanced:
    "Prioritize natural idiom, tone, and subtle nuance over literal word-for-word translation.",
  concise:
    "Keep the translation crisp, clear, and concise while preserving the exact meaning.",
  academic:
    "Use formal, precise, and domain-appropriate terminology suitable for technical or academic reading.",
};

export interface NuancelySettings {
  activeProviderId: string;
  providers: ProviderConfig[];
  targetLang: TargetLanguage;
  translationStyle: TranslationStyle;
  systemPrompt: string;
  stylePrompts: Record<TranslationStyle, string>;
  pageTranslationMode: PageTranslationMode;
  bilingualBlockStyle: BilingualBlockStyle;
  enableFloatingBall: boolean;
  floatingBallSide: FloatingBallSide;
  floatingBallTopPercent: number;
  floatingBallHiddenHosts: string[];
  enableSelectionPopover: boolean;
  selectionTriggerMode: SelectionTriggerMode;
  selectionTargetLang: TargetLanguage;
  selectionTranslationStyle: TranslationStyle;
  quickTargetLang: TargetLanguage;
  quickTranslationStyle: TranslationStyle;
  enableYoutubeSubtitles: boolean;
  subtitleAutoEnable: boolean;
  subtitleDisplayMode: SubtitleDisplayMode;
}

export const DEFAULT_SETTINGS: NuancelySettings = {
  activeProviderId: "openai",
  providers: createDefaultProviders(),
  targetLang: "zh-CN",
  translationStyle: "nuanced",
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  stylePrompts: { ...DEFAULT_STYLE_PROMPTS },
  pageTranslationMode: "bilingual",
  bilingualBlockStyle: "accent",
  enableFloatingBall: true,
  floatingBallSide: "right",
  floatingBallTopPercent: 62,
  floatingBallHiddenHosts: [],
  enableSelectionPopover: true,
  selectionTriggerMode: "icon",
  selectionTargetLang: "zh-CN",
  selectionTranslationStyle: "nuanced",
  quickTargetLang: "zh-CN",
  quickTranslationStyle: "nuanced",
  enableYoutubeSubtitles: true,
  subtitleAutoEnable: false,
  subtitleDisplayMode: "bilingual",
};

export function getActiveProvider(settings: NuancelySettings): ProviderConfig {
  return (
    settings.providers.find((p) => p.id === settings.activeProviderId) ??
    settings.providers[0] ?? { ...BUILTIN_PROVIDER_DEFAULTS[0]! }
  );
}

export const LANGUAGE_LABELS: Record<TargetLanguage, string> = {
  "zh-CN": "简体中文",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
};

export const STYLE_LABELS: Record<TranslationStyle, string> = {
  nuanced: "地道意译",
  concise: "精炼简洁",
  academic: "学术严谨",
};

export interface TranslatePayload {
  text: string;
  context?: string;
  pageTitle?: string;
  targetLang?: TargetLanguage;
  style?: TranslationStyle;
  providerOverride?: ProviderConfig;
  systemPrompt?: string;
  stylePrompts?: Record<TranslationStyle, string>;
}

export interface TranslateResult {
  translatedText: string;
  provider: string;
  isMock: boolean;
  error?: string;
}

export interface TranslateBatchPayload {
  items: string[];
  pageTitle?: string;
  targetLang?: TargetLanguage;
  style?: TranslationStyle;
}

export interface TranslateBatchResult {
  translations: string[];
  provider: string;
  isMock: boolean;
  error?: string;
}

export interface SyncRulesResult {
  count: number;
  updatedAt: number;
  error?: string;
}

export interface BilingualPageState {
  active: boolean;
  failedCount: number;
  matchedCount?: number;
  translatedCount?: number;
  ruleId?: string;
  rawHits?: number;
  sameLangHits?: number;
}

export interface ModelsResult {
  models: string[];
  error?: string;
}

export function normalizeBlacklistHost(raw: string): string {
  const s = raw.trim().toLowerCase();
  if (!s) return "";
  if (s.startsWith("*.")) {
    const rest =
      s
        .slice(2)
        .replace(/^[a-z]+:\/\//i, "")
        .split(/[/?#]/)[0]
        ?.replace(/:\d+$/, "")
        .replace(/^\.+|\.+$/g, "") ?? "";
    return rest && !/\s/.test(rest) ? `*.${rest}` : "";
  }
  if (/^[a-z]+:\/\//i.test(s)) {
    try {
      return new URL(s).hostname.toLowerCase();
    } catch {
      // Fall through
    }
  }
  const hostOnly = (s.split(/[/?#]/)[0] ?? "")
    .replace(/:\d+$/, "")
    .replace(/^\.+|\.+$/g, "");
  if (!hostOnly || /\s/.test(hostOnly)) return "";
  return hostOnly;
}

export function isHostHiddenForFloatingBall(
  hostname: string,
  hiddenHosts: readonly string[],
): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return hiddenHosts.some((raw) => {
    const pat = raw.trim().toLowerCase();
    if (!pat) return false;
    if (pat.startsWith("*.")) {
      const base = pat.slice(2);
      return Boolean(base) && (host === base || host.endsWith(`.${base}`));
    }
    return host === pat;
  });
}

export type RuntimeMessage =
  | { type: "TRANSLATE_TEXT"; payload: TranslatePayload }
  | { type: "TRANSLATE_BATCH"; payload: TranslateBatchPayload }
  | { type: "FETCH_MODELS"; payload: { provider: ProviderConfig } }
  | { type: "SYNC_SITE_RULES"; payload: { url: string } }
  | { type: "OPEN_POPUP_SETTINGS" }
  | { type: "TOGGLE_PAGE_BILINGUAL" }
  | { type: "RESCAN_PAGE_BILINGUAL" }
  | { type: "GET_PAGE_BILINGUAL_STATE" }
  | { type: "RETRY_FAILED_BILINGUAL" }
  | { type: "SHOW_SELECTION_TRANSLATION"; payload: { text: string } };
