import {
  DEFAULT_RULES_SUBSCRIPTION_URL,
  type SubscribedRulesState,
} from "./siteRules.ts";
import {
  DEFAULT_SETTINGS,
  DEFAULT_STYLE_PROMPTS,
  DEFAULT_SYSTEM_PROMPT,
  createDefaultProviders,
  type FloatingBallSide,
  type NuancelySettings,
  type TranslationStyle,
} from "./types.ts";

const SETTINGS_KEY = "nuancely:settings";
const SUBSCRIBED_RULES_KEY = "nuancely:subscribed_rules";

function resolveSettings(raw: unknown): NuancelySettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SETTINGS, providers: createDefaultProviders() };
  }
  const stored = raw as Partial<NuancelySettings>;
  const providers =
    Array.isArray(stored.providers) && stored.providers.length > 0
      ? stored.providers
      : createDefaultProviders();
  const activeProviderId =
    stored.activeProviderId &&
    providers.some((p) => p.id === stored.activeProviderId)
      ? stored.activeProviderId
      : (providers[0]?.id ?? DEFAULT_SETTINGS.activeProviderId);

  const floatingBallHiddenHosts = Array.isArray(stored.floatingBallHiddenHosts)
    ? stored.floatingBallHiddenHosts.filter(
        (h): h is string => typeof h === "string" && Boolean(h.trim()),
      )
    : [];

  const floatingBallSide: FloatingBallSide =
    stored.floatingBallSide === "left" ||
    stored.floatingBallSide === "right" ||
    stored.floatingBallSide === "top" ||
    stored.floatingBallSide === "bottom"
      ? stored.floatingBallSide
      : "right";

  const systemPrompt =
    typeof stored.systemPrompt === "string"
      ? stored.systemPrompt
      : DEFAULT_SYSTEM_PROMPT;

  const rawStylePrompts =
    stored.stylePrompts && typeof stored.stylePrompts === "object"
      ? (stored.stylePrompts as Partial<Record<TranslationStyle, unknown>>)
      : {};
  const stylePrompts: Record<TranslationStyle, string> = {
    nuanced:
      typeof rawStylePrompts.nuanced === "string"
        ? rawStylePrompts.nuanced
        : DEFAULT_STYLE_PROMPTS.nuanced,
    concise:
      typeof rawStylePrompts.concise === "string"
        ? rawStylePrompts.concise
        : DEFAULT_STYLE_PROMPTS.concise,
    academic:
      typeof rawStylePrompts.academic === "string"
        ? rawStylePrompts.academic
        : DEFAULT_STYLE_PROMPTS.academic,
  };

  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    providers,
    activeProviderId,
    floatingBallSide,
    systemPrompt,
    stylePrompts,
    floatingBallHiddenHosts,
    enableYoutubeSubtitles:
      typeof stored.enableYoutubeSubtitles === "boolean"
        ? stored.enableYoutubeSubtitles
        : DEFAULT_SETTINGS.enableYoutubeSubtitles,
    subtitleAutoEnable:
      typeof stored.subtitleAutoEnable === "boolean"
        ? stored.subtitleAutoEnable
        : DEFAULT_SETTINGS.subtitleAutoEnable,
    subtitleDisplayMode:
      stored.subtitleDisplayMode === "replace" ? "replace" : "bilingual",
  };
}

export async function getSettings(): Promise<NuancelySettings> {
  const stored = await browser.storage.local.get(SETTINGS_KEY);
  return resolveSettings(stored[SETTINGS_KEY]);
}

export async function saveSettings(
  partial: Partial<NuancelySettings>,
): Promise<NuancelySettings> {
  const current = await getSettings();
  const next = resolveSettings({
    ...current,
    ...partial,
  });
  await browser.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function onSettingsChanged(
  callback: (settings: NuancelySettings) => void,
): () => void {
  const listener: Parameters<
    typeof browser.storage.onChanged.addListener
  >[0] = (changes, areaName) => {
    if (areaName !== "local" || !changes[SETTINGS_KEY]) return;
    callback(resolveSettings(changes[SETTINGS_KEY].newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

function resolveSubscribedRules(raw: unknown): SubscribedRulesState {
  if (!raw || typeof raw !== "object") {
    return {
      url: DEFAULT_RULES_SUBSCRIPTION_URL,
      rules: [],
      updatedAt: 0,
      version: 0,
    };
  }
  const obj = raw as Partial<SubscribedRulesState>;
  return {
    url:
      typeof obj.url === "string" && obj.url.trim()
        ? obj.url.trim()
        : DEFAULT_RULES_SUBSCRIPTION_URL,
    rules: Array.isArray(obj.rules) ? obj.rules : [],
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : 0,
    version: typeof obj.version === "number" ? obj.version : 0,
  };
}

export async function getSubscribedRules(): Promise<SubscribedRulesState> {
  const stored = await browser.storage.local.get(SUBSCRIBED_RULES_KEY);
  return resolveSubscribedRules(stored[SUBSCRIBED_RULES_KEY]);
}

export async function saveSubscribedRules(
  state: SubscribedRulesState,
): Promise<SubscribedRulesState> {
  const next = resolveSubscribedRules(state);
  await browser.storage.local.set({ [SUBSCRIBED_RULES_KEY]: next });
  return next;
}

export function onSubscribedRulesChanged(
  callback: (state: SubscribedRulesState) => void,
): () => void {
  const listener: Parameters<
    typeof browser.storage.onChanged.addListener
  >[0] = (changes, areaName) => {
    if (areaName !== "local" || !changes[SUBSCRIBED_RULES_KEY]) return;
    callback(resolveSubscribedRules(changes[SUBSCRIBED_RULES_KEY].newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
