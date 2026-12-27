<script lang="ts">
  import { onMount, tick } from "svelte";
  import BrandLogo from "../../components/BrandLogo.svelte";
  import {
    requestProviderModels,
    requestSyncSiteRules,
    requestTranslation,
    sendTabMessage,
  } from "../../lib/messaging.ts";
  import {
    DEFAULT_RULES_SUBSCRIPTION_URL,
    type SubscribedRulesState,
  } from "../../lib/siteRules.ts";
  import {
    getSettings,
    getSubscribedRules,
    onSettingsChanged,
    onSubscribedRulesChanged,
    saveSettings,
    saveSubscribedRules,
  } from "../../lib/storage.ts";
  import {
    BUILTIN_PROVIDER_DEFAULTS,
    DEFAULT_SETTINGS,
    DEFAULT_STYLE_PROMPTS,
    DEFAULT_SYSTEM_PROMPT,
    LANGUAGE_LABELS,
    PROTOCOL_LABELS,
    STYLE_LABELS,
    doesProviderRequireKey,
    isHostHiddenForFloatingBall,
    isProviderConfigured,
    normalizeBlacklistHost,
    type ApiProtocol,
    type BilingualBlockStyle,
    type BilingualPageState,
    type FloatingBallSide,
    type NuancelySettings,
    type PageTranslationMode,
    type ProviderConfig,
    type SelectionTriggerMode,
    type TargetLanguage,
    type TranslateResult,
    type TranslationStyle,
  } from "../../lib/types.ts";

  type SettingsSection =
    | "reading"
    | "floating"
    | "selection"
    | "prompts"
    | "rules"
    | "providers";

  const SETTINGS_NAV_ITEMS: ReadonlyArray<{
    id: SettingsSection;
    label: string;
  }> = [
    { id: "reading", label: "网页翻译" },
    { id: "floating", label: "网页悬浮球" },
    { id: "selection", label: "划词翻译" },
    { id: "prompts", label: "翻译提示词" },
    { id: "rules", label: "翻译站点规则订阅" },
    { id: "providers", label: "AI 服务商配置" },
  ];

  function cloneProvider(p: ProviderConfig): ProviderConfig {
    return {
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      model: p.model,
      builtin: Boolean(p.builtin),
      requiresKey: p.requiresKey !== false,
    };
  }

  function cloneSettings(source: NuancelySettings): NuancelySettings {
    return {
      activeProviderId: source.activeProviderId,
      providers: source.providers.map(cloneProvider),
      targetLang: source.targetLang,
      translationStyle: source.translationStyle,
      systemPrompt: source.systemPrompt,
      stylePrompts: {
        nuanced: source.stylePrompts.nuanced,
        concise: source.stylePrompts.concise,
        academic: source.stylePrompts.academic,
      },
      pageTranslationMode: source.pageTranslationMode,
      bilingualBlockStyle: source.bilingualBlockStyle,
      enableFloatingBall: source.enableFloatingBall,
      floatingBallSide: source.floatingBallSide,
      floatingBallTopPercent: source.floatingBallTopPercent,
      floatingBallHiddenHosts: [...source.floatingBallHiddenHosts],
      enableSelectionPopover: source.enableSelectionPopover,
      selectionTriggerMode: source.selectionTriggerMode,
      selectionTargetLang: source.selectionTargetLang,
      selectionTranslationStyle: source.selectionTranslationStyle,
      quickTargetLang: source.quickTargetLang,
      quickTranslationStyle: source.quickTranslationStyle,
      enableYoutubeSubtitles: source.enableYoutubeSubtitles,
      subtitleAutoEnable: source.subtitleAutoEnable,
      subtitleDisplayMode: source.subtitleDisplayMode,
    };
  }

  let savedSettings = $state<NuancelySettings>(cloneSettings(DEFAULT_SETTINGS));
  let draftSettings = $state<NuancelySettings>(cloneSettings(DEFAULT_SETTINGS));
  let editingProviderId = $state<string>(DEFAULT_SETTINGS.activeProviderId);
  let savingSettings = $state(false);
  let view = $state<"main" | "settings">("main");
  let activeSettingsSection = $state<SettingsSection>("reading");
  let scrollContainerEl = $state<HTMLDivElement | null>(null);

  let activeTabId = $state<number | null>(null);
  let activeTabTitle = $state("");
  let activeTabHost = $state("");
  let bilingualActive = $state(false);
  let bilingualPending = $state(false);
  let failedCount = $state(0);
  let matchedCount = $state(0);
  let translatedCount = $state(0);
  let rawHits = $state(0);
  let sameLangHits = $state(0);
  let pageRuleId = $state("");
  let retryingFailed = $state(false);
  let rescanningPage = $state(false);
  let rescanFlash = $state(false);
  let rescanFlashTimer: ReturnType<typeof setTimeout> | undefined;
  let tabUnavailable = $state(false);

  let quickText = $state("");
  let quickLoading = $state(false);
  let quickResult = $state<TranslateResult | null>(null);

  let showApiKey = $state(false);
  let savedFlash = $state(false);
  let testing = $state(false);
  let testResult = $state<TranslateResult | null>(null);

  let loadingModels = $state(false);
  let modelsError = $state("");
  let fetchedModelsMap = $state<Record<string, string[]>>({});

  let subscribedRules = $state<SubscribedRulesState>({
    url: DEFAULT_RULES_SUBSCRIPTION_URL,
    rules: [],
    updatedAt: 0,
  });
  let ruleUrl = $state(DEFAULT_RULES_SUBSCRIPTION_URL);
  let syncingRules = $state(false);
  let rulesSyncedFlash = $state(false);
  let syncRulesError = $state("");

  let newBlockedHost = $state("");
  let editingHostIndex = $state<number | null>(null);
  let editingHostValue = $state("");

  let editingPromptStyle = $state<TranslationStyle>("nuanced");
  let systemPromptTextareaEl = $state<HTMLTextAreaElement | null>(null);

  let apiKeyInputEl = $state<HTMLInputElement | null>(null);
  let modelInputEl = $state<HTMLInputElement | null>(null);
  let saveFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  let rulesFlashTimer: ReturnType<typeof setTimeout> | undefined;

  const languages = Object.entries(LANGUAGE_LABELS) as Array<
    [TargetLanguage, string]
  >;
  const styles = Object.entries(STYLE_LABELS) as Array<
    [TranslationStyle, string]
  >;
  const protocols = Object.entries(PROTOCOL_LABELS) as Array<
    [ApiProtocol, string]
  >;

  const isCoreSettingsDirty = $derived(
    JSON.stringify(cloneSettings(draftSettings)) !==
      JSON.stringify(cloneSettings(savedSettings)),
  );

  const normalizedDraftRuleUrl = $derived(
    ruleUrl.trim() || DEFAULT_RULES_SUBSCRIPTION_URL,
  );

  const isRuleUrlDirty = $derived(
    normalizedDraftRuleUrl !==
      (subscribedRules.url || DEFAULT_RULES_SUBSCRIPTION_URL),
  );

  const isSettingsDirty = $derived(isCoreSettingsDirty || isRuleUrlDirty);

  const savedActiveProvider = $derived<ProviderConfig>(
    savedSettings.providers.find(
      (p) => p.id === savedSettings.activeProviderId,
    ) ??
      savedSettings.providers[0] ??
      BUILTIN_PROVIDER_DEFAULTS[0]!,
  );

  const selectableProviders = $derived(
    savedSettings.providers.filter(
      (p) => isProviderConfigured(p) || p.id === savedActiveProvider.id,
    ),
  );

  const editingProviderIndex = $derived.by(() => {
    const idx = draftSettings.providers.findIndex(
      (p) => p.id === editingProviderId,
    );
    return idx >= 0 ? idx : 0;
  });

  const editingProvider = $derived<ProviderConfig>(
    draftSettings.providers[editingProviderIndex] ??
      DEFAULT_SETTINGS.providers[0] ??
      BUILTIN_PROVIDER_DEFAULTS[0]!,
  );

  const activeModelsList = $derived<string[]>(
    fetchedModelsMap[editingProvider.id] ?? [],
  );

  function isSavedProviderConfigured(providerId: string): boolean {
    const saved = savedSettings.providers.find((p) => p.id === providerId);
    return saved ? isProviderConfigured(saved) : false;
  }

  async function initPopup() {
    const initial = await getSettings();
    savedSettings = cloneSettings(initial);
    draftSettings = cloneSettings(initial);
    editingProviderId = initial.activeProviderId;
    if (window.location.hash === "#settings") {
      view = "settings";
    } else {
      const pendingRaw = await browser.storage.local.get(
        "nuancely:pending_view",
      );
      const pending = pendingRaw["nuancely:pending_view"] as
        | { view?: string; at?: number }
        | undefined;
      if (pending) {
        await browser.storage.local.remove("nuancely:pending_view");
        if (
          pending.view === "settings" &&
          typeof pending.at === "number" &&
          Date.now() - pending.at < 5000
        ) {
          view = "settings";
        }
      }
    }
    subscribedRules = await getSubscribedRules();
    ruleUrl = subscribedRules.url;
    if (subscribedRules.rules.length === 0 && subscribedRules.updatedAt === 0) {
      void handleSyncRules({ silent: true });
    }
    const [tab] = await browser.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (tab?.id) {
      activeTabId = tab.id;
      activeTabTitle = tab.title ?? "";
      if (tab.url && /^https?:\/\//i.test(tab.url)) {
        try {
          activeTabHost = new URL(tab.url).hostname.toLowerCase();
        } catch {
          activeTabHost = "";
        }
      } else {
        activeTabHost = "";
      }
      try {
        const res = await sendTabMessage<BilingualPageState>(tab.id, {
          type: "GET_PAGE_BILINGUAL_STATE",
        });
        bilingualActive = Boolean(res?.active);
        failedCount = res?.failedCount ?? 0;
        matchedCount = res?.matchedCount ?? 0;
        translatedCount = res?.translatedCount ?? 0;
        rawHits = res?.rawHits ?? 0;
        sameLangHits = res?.sameLangHits ?? 0;
        pageRuleId = res?.ruleId ?? "";
      } catch {
        tabUnavailable = true;
      }
    }
  }

  onMount(() => {
    const stopWatchingRules = onSubscribedRulesChanged((next) => {
      subscribedRules = next;
    });
    const stopWatchingSettings = onSettingsChanged((next) => {
      savedSettings = cloneSettings(next);
      if (view === "main" || (!savingSettings && !isCoreSettingsDirty)) {
        draftSettings = cloneSettings(next);
        if (!draftSettings.providers.some((p) => p.id === editingProviderId)) {
          editingProviderId = next.activeProviderId;
        }
      }
    });
    void initPopup();
    return () => {
      stopWatchingRules();
      stopWatchingSettings();
    };
  });

  function flashSaved() {
    savedFlash = true;
    if (saveFeedbackTimer) clearTimeout(saveFeedbackTimer);
    saveFeedbackTimer = setTimeout(() => {
      savedFlash = false;
    }, 1600);
  }

  async function switchMainActiveProvider(id: string) {
    const next = await saveSettings({ activeProviderId: id });
    savedSettings = cloneSettings(next);
    draftSettings = cloneSettings(next);
    editingProviderId = next.activeProviderId;
  }

  function inspectProviderTab(id: string) {
    editingProviderId = id;
    testResult = null;
    modelsError = "";
  }

  function addCustomProvider() {
    const existingCustomCount = draftSettings.providers.filter(
      (p) => !p.builtin,
    ).length;
    const id = `custom-${Date.now().toString(36)}`;
    const newProvider: ProviderConfig = {
      id,
      name: `自定义 ${existingCustomCount + 1}`,
      protocol: "openai",
      baseUrl: "",
      apiKey: "",
      model: "",
      builtin: false,
      requiresKey: true,
    };
    draftSettings.providers.push(newProvider);
    editingProviderId = id;
    testResult = null;
    modelsError = "";
  }

  function deleteEditingProvider() {
    if (editingProvider.builtin || draftSettings.providers.length <= 1) return;
    const targetId = editingProvider.id;
    draftSettings.providers = draftSettings.providers.filter(
      (p) => p.id !== targetId,
    );
    const fallbackId =
      draftSettings.providers[0]?.id ?? DEFAULT_SETTINGS.activeProviderId;
    if (draftSettings.activeProviderId === targetId) {
      draftSettings.activeProviderId = fallbackId;
    }
    editingProviderId = draftSettings.providers.some(
      (p) => p.id === draftSettings.activeProviderId,
    )
      ? draftSettings.activeProviderId
      : fallbackId;
    testResult = null;
    modelsError = "";
  }

  function resetBuiltinDefaults() {
    const template = BUILTIN_PROVIDER_DEFAULTS.find(
      (p) => p.id === editingProvider.id,
    );
    if (!template) return;
    const target = draftSettings.providers[editingProviderIndex];
    if (!target) return;
    target.protocol = template.protocol;
    target.baseUrl = template.baseUrl;
    target.model = template.model;
    if (target.id === "magpie" && !target.apiKey.trim()) {
      target.apiKey = "magpie";
    }
    testResult = null;
    modelsError = "";
  }

  function setActiveProtocol(protocol: ApiProtocol) {
    const target = draftSettings.providers[editingProviderIndex];
    if (!target) return;
    target.protocol = protocol;
    testResult = null;
    modelsError = "";
  }

  function handleTrimBlur(field: "baseUrl" | "apiKey" | "model" | "name") {
    const target = draftSettings.providers[editingProviderIndex];
    if (!target) return;
    if (field === "name") {
      target.name = target.name.trim() || "未命名服务";
    } else {
      target[field] = target[field].trim();
    }
  }

  function handleModelSelect(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (!value) return;
    const target = draftSettings.providers[editingProviderIndex];
    if (!target) return;
    target.model = value;
  }

  async function loadModelsForEditingProvider() {
    const providerId = editingProvider.id;
    const snapshot = cloneProvider(editingProvider);
    loadingModels = true;
    modelsError = "";
    try {
      const res = await requestProviderModels(snapshot);
      if (res.models.length > 0) {
        fetchedModelsMap = {
          ...fetchedModelsMap,
          [providerId]: res.models,
        };
        const target = draftSettings.providers.find((p) => p.id === providerId);
        const firstModel = res.models[0];
        if (target && firstModel && !target.model.trim()) {
          target.model = firstModel;
        }
      } else if (res.error && editingProvider.id === providerId) {
        modelsError = res.error;
      }
    } catch (error) {
      if (editingProvider.id === providerId) {
        modelsError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (editingProvider.id === providerId) {
        loadingModels = false;
      }
    }
  }

  function setBilingualBlockStyle(style: BilingualBlockStyle) {
    draftSettings.bilingualBlockStyle = style;
  }

  async function handleSaveSettings() {
    if (savingSettings) return;
    savingSettings = true;
    try {
      if (editingHostIndex !== null) {
        saveEditedBlockedHost(editingHostIndex);
      }
      for (const provider of draftSettings.providers) {
        provider.name = provider.name.trim() || "未命名服务";
        provider.baseUrl = provider.baseUrl.trim();
        provider.apiKey = provider.apiKey.trim();
        provider.model = provider.model.trim();
      }
      const currentActive = draftSettings.providers.find(
        (p) => p.id === draftSettings.activeProviderId,
      );
      const currentEditing = draftSettings.providers.find(
        (p) => p.id === editingProviderId,
      );
      if (!currentActive || !isProviderConfigured(currentActive)) {
        if (currentEditing && isProviderConfigured(currentEditing)) {
          draftSettings.activeProviderId = currentEditing.id;
        } else {
          const firstConfigured = draftSettings.providers.find((p) =>
            isProviderConfigured(p),
          );
          if (firstConfigured) {
            draftSettings.activeProviderId = firstConfigured.id;
          }
        }
      }
      const persisted = await saveSettings(cloneSettings(draftSettings));
      savedSettings = cloneSettings(persisted);
      draftSettings = cloneSettings(persisted);
      if (!draftSettings.providers.some((p) => p.id === editingProviderId)) {
        editingProviderId = persisted.activeProviderId;
      }
      if (isRuleUrlDirty) {
        const nextUrl = normalizedDraftRuleUrl;
        subscribedRules = await saveSubscribedRules({
          ...$state.snapshot(subscribedRules),
          url: nextUrl,
        });
        ruleUrl = subscribedRules.url;
      }
      flashSaved();
    } finally {
      savingSettings = false;
    }
  }

  function discardDraftSettings() {
    draftSettings = cloneSettings(savedSettings);
    ruleUrl = subscribedRules.url || DEFAULT_RULES_SUBSCRIPTION_URL;
    editingProviderId = savedSettings.activeProviderId;
    newBlockedHost = "";
    cancelEditBlockedHost();
    testResult = null;
    modelsError = "";
  }

  function formatSyncTime(ts: number): string {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  async function handleSyncRules(options?: { silent?: boolean }) {
    syncingRules = true;
    syncRulesError = "";
    try {
      const targetUrl = ruleUrl.trim() || DEFAULT_RULES_SUBSCRIPTION_URL;
      ruleUrl = targetUrl;
      const res = await requestSyncSiteRules(targetUrl);
      if (res.error) {
        syncRulesError = res.error;
      } else {
        subscribedRules = await getSubscribedRules();
        if (!options?.silent) {
          rulesSyncedFlash = true;
          if (rulesFlashTimer) clearTimeout(rulesFlashTimer);
          rulesFlashTimer = setTimeout(() => {
            rulesSyncedFlash = false;
          }, 1800);
        }
      }
    } catch (error) {
      syncRulesError = error instanceof Error ? error.message : String(error);
    } finally {
      syncingRules = false;
    }
  }

  async function handleTestConnection() {
    testing = true;
    testResult = null;
    try {
      testResult = await requestTranslation({
        text: "Let's not boil the ocean on day one.",
        pageTitle: "Startup Product Kickoff Notes",
        targetLang: draftSettings.targetLang,
        style: draftSettings.translationStyle,
        providerOverride: cloneProvider(editingProvider),
        systemPrompt: draftSettings.systemPrompt,
        stylePrompts: {
          nuanced: draftSettings.stylePrompts.nuanced,
          concise: draftSettings.stylePrompts.concise,
          academic: draftSettings.stylePrompts.academic,
        },
      });
    } finally {
      testing = false;
    }
  }

  async function toggleBilingual() {
    if (!activeTabId || bilingualPending) return;
    bilingualPending = true;
    try {
      const res = await sendTabMessage<BilingualPageState>(activeTabId, {
        type: "TOGGLE_PAGE_BILINGUAL",
      });
      bilingualActive = Boolean(res?.active);
      failedCount = res?.failedCount ?? 0;
      matchedCount = res?.matchedCount ?? 0;
      translatedCount = res?.translatedCount ?? 0;
      rawHits = res?.rawHits ?? 0;
      sameLangHits = res?.sameLangHits ?? 0;
      pageRuleId = res?.ruleId ?? "";
      tabUnavailable = false;
    } catch {
      tabUnavailable = true;
    } finally {
      bilingualPending = false;
    }
  }

  async function retryFailedOnPage() {
    if (!activeTabId || retryingFailed) return;
    retryingFailed = true;
    try {
      const res = await sendTabMessage<BilingualPageState>(activeTabId, {
        type: "RETRY_FAILED_BILINGUAL",
      });
      bilingualActive = Boolean(res?.active);
      failedCount = res?.failedCount ?? 0;
      matchedCount = res?.matchedCount ?? 0;
      translatedCount = res?.translatedCount ?? 0;
      rawHits = res?.rawHits ?? 0;
      sameLangHits = res?.sameLangHits ?? 0;
      pageRuleId = res?.ruleId ?? "";
    } catch {
      tabUnavailable = true;
    } finally {
      retryingFailed = false;
    }
  }

  async function rescanPage() {
    if (!activeTabId || rescanningPage) return;
    rescanningPage = true;
    try {
      const res = await sendTabMessage<BilingualPageState>(activeTabId, {
        type: "RESCAN_PAGE_BILINGUAL",
      });
      bilingualActive = Boolean(res?.active);
      failedCount = res?.failedCount ?? 0;
      matchedCount = res?.matchedCount ?? 0;
      translatedCount = res?.translatedCount ?? 0;
      rawHits = res?.rawHits ?? 0;
      sameLangHits = res?.sameLangHits ?? 0;
      pageRuleId = res?.ruleId ?? "";
      tabUnavailable = false;
      rescanFlash = true;
      if (rescanFlashTimer) clearTimeout(rescanFlashTimer);
      rescanFlashTimer = setTimeout(() => {
        rescanFlash = false;
      }, 1200);
    } catch {
      tabUnavailable = true;
    } finally {
      rescanningPage = false;
    }
  }

  function updatePageLanguage(event: Event) {
    draftSettings.targetLang = (event.currentTarget as HTMLSelectElement)
      .value as TargetLanguage;
  }

  function updatePageStyle(style: TranslationStyle) {
    draftSettings.translationStyle = style;
  }

  async function updateQuickLanguage(event: Event) {
    const quickTargetLang = (event.currentTarget as HTMLSelectElement)
      .value as TargetLanguage;
    const next = await saveSettings({ quickTargetLang });
    savedSettings = cloneSettings(next);
    draftSettings = cloneSettings(next);
    if (quickText.trim() && quickResult && !quickLoading) {
      void handleQuickTranslate();
    }
  }

  async function updateQuickStyle(event: Event) {
    const quickTranslationStyle = (event.currentTarget as HTMLSelectElement)
      .value as TranslationStyle;
    const next = await saveSettings({ quickTranslationStyle });
    savedSettings = cloneSettings(next);
    draftSettings = cloneSettings(next);
    if (quickText.trim() && quickResult && !quickLoading) {
      void handleQuickTranslate();
    }
  }

  async function handleQuickTranslate() {
    const text = quickText.trim();
    if (!text || quickLoading) return;
    quickLoading = true;
    quickResult = null;
    try {
      quickResult = await requestTranslation({
        text,
        pageTitle: activeTabTitle,
        targetLang: savedSettings.quickTargetLang,
        style: savedSettings.quickTranslationStyle,
      });
    } finally {
      quickLoading = false;
    }
  }

  function handleTextareaKeydown(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void handleQuickTranslate();
    }
  }

  function setPageTranslationMode(mode: PageTranslationMode) {
    draftSettings.pageTranslationMode = mode;
  }

  function setFloatingBallSide(side: FloatingBallSide) {
    draftSettings.floatingBallSide = side;
  }

  function removeHiddenFloatingBallHost(host: string) {
    draftSettings.floatingBallHiddenHosts =
      draftSettings.floatingBallHiddenHosts.filter((h) => h !== host);
    editingHostIndex = null;
    editingHostValue = "";
  }

  function addBlockedHost() {
    const normalized = normalizeBlacklistHost(newBlockedHost);
    if (!normalized) return;
    if (!draftSettings.floatingBallHiddenHosts.includes(normalized)) {
      draftSettings.floatingBallHiddenHosts = [
        ...draftSettings.floatingBallHiddenHosts,
        normalized,
      ];
    }
    newBlockedHost = "";
  }

  function blockActiveTabHost() {
    if (!activeTabHost) return;
    if (
      !isHostHiddenForFloatingBall(
        activeTabHost,
        draftSettings.floatingBallHiddenHosts,
      )
    ) {
      draftSettings.floatingBallHiddenHosts = [
        ...draftSettings.floatingBallHiddenHosts,
        activeTabHost,
      ];
    }
  }

  function unblockActiveTabHost() {
    if (!activeTabHost) return;
    draftSettings.floatingBallHiddenHosts =
      draftSettings.floatingBallHiddenHosts.filter(
        (entry) => !isHostHiddenForFloatingBall(activeTabHost, [entry]),
      );
    editingHostIndex = null;
    editingHostValue = "";
  }

  function startEditBlockedHost(index: number, current: string) {
    editingHostIndex = index;
    editingHostValue = current;
  }

  function cancelEditBlockedHost() {
    editingHostIndex = null;
    editingHostValue = "";
  }

  function saveEditedBlockedHost(index: number) {
    const normalized = normalizeBlacklistHost(editingHostValue);
    if (!normalized) {
      cancelEditBlockedHost();
      return;
    }
    const next = [...draftSettings.floatingBallHiddenHosts];
    next[index] = normalized;
    draftSettings.floatingBallHiddenHosts = Array.from(new Set(next));
    cancelEditBlockedHost();
  }

  function handleAddHostKeydown(event: KeyboardEvent) {
    if (event.key === "Enter") {
      event.preventDefault();
      addBlockedHost();
    }
  }

  function handleEditHostKeydown(event: KeyboardEvent, index: number) {
    if (event.key === "Enter") {
      event.preventDefault();
      saveEditedBlockedHost(index);
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancelEditBlockedHost();
    }
  }

  function setSelectionTriggerMode(mode: SelectionTriggerMode) {
    draftSettings.selectionTriggerMode = mode;
  }

  function updateSelectionStyle(style: TranslationStyle) {
    draftSettings.selectionTranslationStyle = style;
  }

  function insertPromptToken(token: string) {
    const el = systemPromptTextareaEl;
    if (!el) {
      draftSettings.systemPrompt = `${draftSettings.systemPrompt}${draftSettings.systemPrompt ? " " : ""}${token}`;
      return;
    }
    const start = el.selectionStart ?? draftSettings.systemPrompt.length;
    const end = el.selectionEnd ?? start;
    const current = draftSettings.systemPrompt;
    draftSettings.systemPrompt = `${current.slice(0, start)}${token}${current.slice(end)}`;
    void tick().then(() => {
      el.focus();
      const nextPos = start + token.length;
      el.setSelectionRange(nextPos, nextPos);
    });
  }

  function resetDefaultPrompts() {
    draftSettings.systemPrompt = DEFAULT_SYSTEM_PROMPT;
    draftSettings.stylePrompts = { ...DEFAULT_STYLE_PROMPTS };
  }

  function selectSettingsSection(section: SettingsSection) {
    activeSettingsSection = section;
    scrollContainerEl?.scrollTo({ top: 0 });
  }

  async function toggleSettingsView() {
    if (view === "main") {
      draftSettings = cloneSettings(savedSettings);
      editingProviderId = savedSettings.activeProviderId;
      ruleUrl = subscribedRules.url || DEFAULT_RULES_SUBSCRIPTION_URL;
      view = "settings";
      activeSettingsSection = "reading";
      await tick();
      scrollContainerEl?.scrollTo({ top: 0 });
    } else {
      discardDraftSettings();
      view = "main";
    }
  }

  async function openProviderConfig() {
    draftSettings = cloneSettings(savedSettings);
    editingProviderId = savedSettings.activeProviderId;
    ruleUrl = subscribedRules.url || DEFAULT_RULES_SUBSCRIPTION_URL;
    view = "settings";
    activeSettingsSection = "providers";
    await tick();
    scrollContainerEl?.scrollTo({ top: 0 });
    if (
      !doesProviderRequireKey(editingProvider) ||
      !editingProvider.model.trim()
    ) {
      modelInputEl?.focus({ preventScroll: true });
    } else {
      apiKeyInputEl?.focus({ preventScroll: true });
    }
  }

  function getApiKeyPlaceholder(provider: ProviderConfig): string {
    if (provider.id === "magpie") return "magpie（默认本地令牌）";
    if (provider.id === "ollama") return "本地可留空";
    if (provider.protocol === "gemini") return "AIza...";
    if (provider.protocol === "anthropic") return "sk-ant-...";
    return "sk-...";
  }

  function getProviderHint(provider: ProviderConfig): string {
    if (provider.id === "magpie") return "本地网关 127.0.0.1:3425";
    if (provider.id === "ollama") return "本地模型，免填密钥";
    return PROTOCOL_LABELS[provider.protocol];
  }
</script>

<main
  class="{view === 'settings'
    ? 'w-[680px] h-[580px]'
    : 'w-[380px] max-h-[600px]'} flex flex-col overflow-hidden"
>
  <div
    class="shrink-0 px-4 {view === 'settings'
      ? 'py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950'
      : 'pt-4 pb-0'}"
  >
    <header class="flex items-center justify-between">
      <div class="flex items-center gap-2.5">
        <BrandLogo size={32} class="shadow-xs rounded-[7px]" />
        <div>
          <h1 class="text-sm font-semibold leading-tight tracking-tight">
            知意 Nuancely
          </h1>
          <p class="text-[11px] text-slate-500 dark:text-slate-400">
            {view === "settings"
              ? "阅读偏好与服务商设置"
              : "不止译字，更知真意"}
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <button
          type="button"
          onclick={toggleSettingsView}
          class="rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5] transition cursor-pointer"
          title={view === "settings" ? "返回翻译面板" : "打开设置"}
        >
          {view === "settings" ? "← 返回" : "设置"}
        </button>
      </div>
    </header>
  </div>

  {#if view === "main"}
    <div
      bind:this={scrollContainerEl}
      class="relative flex-1 overflow-y-auto px-4 pt-3.5 pb-4 space-y-3.5"
    >
      <section>
        <button
          type="button"
          onclick={toggleBilingual}
          disabled={tabUnavailable}
          class="w-full flex flex-col items-center justify-center gap-1 rounded-xl px-4 py-2.5 transition-colors duration-150 select-none outline-none focus-visible:ring-2 focus-visible:ring-[#5BA4E6]/70 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed {bilingualActive
            ? 'bg-[#1D5B96] hover:bg-[#164A7A] dark:bg-[#2B74B8] dark:hover:bg-[#3482CA] dark:ring-1 dark:ring-[#5BA4E6]/40 text-white shadow-xs'
            : 'bg-[#0F2B46] hover:bg-[#163A5F] dark:bg-[#153656] dark:hover:bg-[#1B446B] dark:ring-1 dark:ring-[#5BA4E6]/25 text-white shadow-xs'}"
        >
          <span class="text-[15px] font-semibold leading-snug tracking-wide">
            {bilingualActive ? "恢复原文" : "立即翻译"}
          </span>
          <kbd
            class="rounded bg-white/15 px-1.5 py-px text-[10px] font-mono font-normal leading-tight tracking-wide text-white/85"
          >
            Alt+T
          </kbd>
        </button>
        {#if tabUnavailable}
          <p class="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            当前页面暂不可注入（浏览器内部页，或请刷新网页 ⌘R 后重试）。
          </p>
        {/if}
        {#if bilingualActive}
          <div
            class="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400"
          >
            <p class="min-w-0 truncate">
              {#if matchedCount === 0 && sameLangHits > 0}
                规则：{pageRuleId || "default"} · 已跳过
                {sameLangHits} 段同语言内容
              {:else if matchedCount === 0}
                规则：{pageRuleId || "default"} · 已识别 0 段（原始命中
                {rawHits}）
              {:else}
                规则：{pageRuleId || "default"} · 已识别 {matchedCount} 段（已译
                {translatedCount} 段）
              {/if}
            </p>
            <button
              type="button"
              onclick={rescanPage}
              disabled={rescanningPage}
              title="不刷新网页，强制重新扫描页面上延迟加载的可翻译块"
              class="shrink-0 font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline cursor-pointer disabled:opacity-50"
            >
              {rescanningPage
                ? "扫描中…"
                : rescanFlash
                  ? "✓ 已扫描"
                  : "↻ 重新扫描"}
            </button>
          </div>
        {/if}
        {#if bilingualActive && failedCount > 0}
          <div
            class="mt-2 flex items-center justify-between rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/40 px-3 py-1.5 text-xs"
          >
            <span class="text-red-700 dark:text-red-300">
              本页有 {failedCount} 处翻译失败
            </span>
            <button
              type="button"
              onclick={retryFailedOnPage}
              disabled={retryingFailed}
              class="font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline cursor-pointer disabled:opacity-50"
            >
              重试全部
            </button>
          </div>
        {/if}
      </section>

      <section
        class="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 space-y-2"
      >
        <div
          class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs focus-within:border-[#1D5B96] dark:focus-within:border-[#5BA4E6] focus-within:ring-2 focus-within:ring-[#1D5B96]/10 dark:focus-within:ring-[#5BA4E6]/15 transition"
        >
          <textarea
            bind:value={quickText}
            onkeydown={handleTextareaKeydown}
            rows="3"
            placeholder="输入或粘贴文本快速翻译（⌘/Ctrl + Enter）…"
            class="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1.5 text-xs leading-relaxed outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500"
          ></textarea>

          <div class="flex items-center justify-between gap-2 px-2 pb-2 pt-0.5">
            <div class="flex items-center gap-1.5">
              <div class="relative inline-flex items-center">
                <select
                  aria-label="速译目标语言"
                  value={savedSettings.quickTargetLang}
                  onchange={updateQuickLanguage}
                  class="appearance-none rounded-lg bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200/75 dark:hover:bg-slate-700/80 pl-2 pr-5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 outline-none focus-visible:ring-1 focus-visible:ring-[#1D5B96] dark:focus-visible:ring-[#5BA4E6] cursor-pointer transition-colors"
                >
                  {#each languages as [code, label]}
                    <option value={code}>{label}</option>
                  {/each}
                </select>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  class="pointer-events-none absolute right-1.5 h-2.5 w-2.5 text-slate-400 dark:text-slate-500"
                >
                  <path
                    d="M4 6l4 4 4-4"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </div>

              <div class="relative inline-flex items-center">
                <select
                  aria-label="速译翻译风格"
                  value={savedSettings.quickTranslationStyle}
                  onchange={updateQuickStyle}
                  class="appearance-none rounded-lg bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200/75 dark:hover:bg-slate-700/80 pl-2 pr-5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 outline-none focus-visible:ring-1 focus-visible:ring-[#1D5B96] dark:focus-visible:ring-[#5BA4E6] cursor-pointer transition-colors"
                >
                  {#each styles as [code, label]}
                    <option value={code}>{label}</option>
                  {/each}
                </select>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  class="pointer-events-none absolute right-1.5 h-2.5 w-2.5 text-slate-400 dark:text-slate-500"
                >
                  <path
                    d="M4 6l4 4 4-4"
                    stroke="currentColor"
                    stroke-width="1.6"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </div>
            </div>

            <button
              type="button"
              onclick={handleQuickTranslate}
              disabled={quickLoading || !quickText.trim()}
              class="shrink-0 rounded-lg bg-[#0F2B46] dark:bg-[#1D5B96] hover:bg-[#163A5F] dark:hover:bg-[#246BB0] px-3 py-1 text-[11px] font-medium text-white disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              {quickLoading ? "翻译中…" : "翻译"}
            </button>
          </div>
        </div>

        {#if quickResult}
          <div
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-xs leading-relaxed"
          >
            {#if quickResult.error}
              <p class="text-red-600 dark:text-red-400">{quickResult.error}</p>
            {:else}
              <p class="whitespace-pre-wrap">{quickResult.translatedText}</p>
            {/if}
          </div>
        {/if}

        <div
          class="flex items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500 dark:text-slate-400"
        >
          {#if isProviderConfigured(savedActiveProvider)}
            <div class="relative inline-flex items-center gap-1.5 min-w-0">
              <span
                class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1D5B96] dark:bg-[#5BA4E6]"
                aria-hidden="true"
              ></span>
              <select
                aria-label="切换翻译服务商"
                value={savedActiveProvider.id}
                onchange={(e) =>
                  void switchMainActiveProvider(
                    (e.currentTarget as HTMLSelectElement).value,
                  )
                }
                class="appearance-none max-w-[220px] truncate bg-transparent pr-4 py-0.5 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 outline-none cursor-pointer transition-colors"
              >
                {#each selectableProviders as provider (provider.id)}
                  <option value={provider.id}>
                    {provider.name}{provider.model
                      ? ` · ${provider.model}`
                      : ""}
                  </option>
                {/each}
              </select>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                class="pointer-events-none absolute right-0 h-2.5 w-2.5 text-slate-400 dark:text-slate-500"
              >
                <path
                  d="M4 6l4 4 4-4"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </div>
            <button
              type="button"
              onclick={openProviderConfig}
              class="shrink-0 text-[11px] text-slate-400 dark:text-slate-500 hover:text-[#1D5B96] dark:hover:text-[#5BA4E6] transition-colors cursor-pointer"
            >
              服务商设置
            </button>
          {:else}
            <span class="truncate">
              {#if
                savedActiveProvider.id === "magpie" &&
                !savedActiveProvider.model.trim()
              }
                Magpie 未选模型（<button
                  type="button"
                  onclick={openProviderConfig}
                  class="text-[#1D5B96] dark:text-[#5BA4E6] underline cursor-pointer"
                >
                  去选择
                </button>）
              {:else}
                预览模式（<button
                  type="button"
                  onclick={openProviderConfig}
                  class="text-[#1D5B96] dark:text-[#5BA4E6] underline cursor-pointer"
                >
                  去配置 {savedActiveProvider.name}
                </button>）
              {/if}
            </span>
          {/if}
        </div>
      </section>
    </div>
  {:else}
    <div class="flex-1 min-h-0 flex overflow-hidden">
      <nav
        aria-label="设置分类导航"
        class="w-[192px] shrink-0 border-r border-slate-200/80 dark:border-slate-800/80 bg-slate-100/65 dark:bg-slate-900/55 p-2.5 overflow-y-auto space-y-1"
      >
        {#each SETTINGS_NAV_ITEMS as item (item.id)}
          <button
            type="button"
            onclick={() => selectSettingsSection(item.id)}
            class={[
              "w-full flex items-start gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer",
              activeSettingsSection === item.id
                ? "bg-white dark:bg-[#1D5B96]/35 text-[#0F2B46] dark:text-sky-100 shadow-2xs ring-1 ring-slate-200/80 dark:ring-[#5BA4E6]/40"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-200",
            ]}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              class="h-[15px] w-[15px] shrink-0 mt-0.5 opacity-80"
            >
              {#if item.id === "reading"}
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  stroke="currentColor"
                  stroke-width="1.35"
                />
                <path
                  d="M2.5 8h11M8 2.2c1.8 1.6 2.8 3.6 2.8 5.8s-1 4.2-2.8 5.8M8 2.2C6.2 3.8 5.2 5.8 5.2 8s1 4.2 2.8 5.8"
                  stroke="currentColor"
                  stroke-width="1.2"
                />
              {:else if item.id === "floating"}
                <circle
                  cx="8"
                  cy="8"
                  r="5.5"
                  stroke="currentColor"
                  stroke-width="1.35"
                />
                <circle cx="8" cy="8" r="2" fill="currentColor" />
              {:else if item.id === "selection"}
                <path
                  d="M3 4.5h10M8 4.5v7M6 11.5h4"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                />
              {:else if item.id === "prompts"}
                <path
                  d="M3.2 4.2l2.6 2.8-2.6 2.8M7.5 11.2h5"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              {:else if item.id === "rules"}
                <path
                  d="M3 4.5h10M3 8h7M3 11.5h8.5"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                />
                <circle cx="12.5" cy="11.5" r="1.2" fill="currentColor" />
              {:else}
                <rect
                  x="3"
                  y="3"
                  width="10"
                  height="10"
                  rx="2.2"
                  stroke="currentColor"
                  stroke-width="1.35"
                />
                <path
                  d="M6 6.5h4M6 9.5h2.5"
                  stroke="currentColor"
                  stroke-width="1.3"
                  stroke-linecap="round"
                />
              {/if}
            </svg>
            <span class="text-left leading-snug break-words">{item.label}</span>
          </button>
        {/each}
      </nav>

      <div
        bind:this={scrollContainerEl}
        class="flex-1 min-w-0 overflow-y-auto p-4"
      >
        {#if activeSettingsSection === "reading"}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5"
          >
            <div>
              <h2 class="text-sm font-semibold">网页翻译</h2>
              <p class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                控制整页翻译的目标语言、风格与排版样式
              </p>
            </div>

            <div class="flex items-center justify-between gap-2">
              <label
                for="page-target-lang"
                class="text-[11px] font-medium text-slate-600 dark:text-slate-300"
              >
                目标语言
              </label>
              <select
                id="page-target-lang"
                value={draftSettings.targetLang}
                onchange={updatePageLanguage}
                class="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
              >
                {#each languages as [code, label]}
                  <option value={code}>{label}</option>
                {/each}
              </select>
            </div>

            <div class="space-y-1.5">
              <span
                class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
              >
                翻译风格
              </span>
              <div class="grid grid-cols-3 gap-1.5">
                {#each styles as [code, label]}
                  <button
                    type="button"
                    onclick={() => updatePageStyle(code)}
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.translationStyle ===
                    code
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
            </div>

            <div
              class="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5"
            >
              <span
                class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
              >
                显示模式
              </span>
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onclick={() => setPageTranslationMode("bilingual")}
                  class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.pageTranslationMode ===
                  'bilingual'
                    ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                >
                  双语对照
                </button>
                <button
                  type="button"
                  onclick={() => setPageTranslationMode("replace")}
                  class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.pageTranslationMode ===
                  'replace'
                    ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                >
                  替换原文
                </button>
              </div>
            </div>

            {#if draftSettings.pageTranslationMode === "bilingual"}
              <div
                class="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5"
              >
                <span
                  class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  双语对照段落样式
                </span>
                <div class="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onclick={() => setBilingualBlockStyle("accent")}
                    class="p-2.5 rounded-lg border text-left text-xs transition cursor-pointer {draftSettings.bilingualBlockStyle ===
                    'accent'
                      ? 'border-[#1D5B96] dark:border-[#5BA4E6] bg-[#0F2B46]/[0.04] dark:bg-[#1D5B96]/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'}"
                  >
                    <div class="font-medium mb-1">侧边竖线</div>
                    <div
                      class="border-l-2 border-[#1D5B96] dark:border-[#5BA4E6] pl-2 text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      示例译文
                    </div>
                  </button>

                  <button
                    type="button"
                    onclick={() => setBilingualBlockStyle("underline")}
                    class="p-2.5 rounded-lg border text-left text-xs transition cursor-pointer {draftSettings.bilingualBlockStyle ===
                    'underline'
                      ? 'border-[#1D5B96] dark:border-[#5BA4E6] bg-[#0F2B46]/[0.04] dark:bg-[#1D5B96]/20'
                      : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'}"
                  >
                    <div class="font-medium mb-1">下划线轻柔</div>
                    <div
                      class="border-b border-dashed border-[#1D5B96]/70 dark:border-[#5BA4E6]/70 pb-0.5 text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      示例译文
                    </div>
                  </button>
                </div>
              </div>
            {/if}
          </section>
        {:else if activeSettingsSection === "floating"}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5"
          >
            <div>
              <h2 class="text-sm font-semibold">网页悬浮球</h2>
              <p class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                在网页边缘停靠快捷翻译入口与网站黑名单
              </p>
            </div>

            <label
              class="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 cursor-pointer"
            >
              <div>
                <div class="text-xs font-medium">启用网页悬浮球</div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">
                  在网页边缘显示可拖动的快捷翻译悬浮球
                </div>
              </div>
              <input
                type="checkbox"
                bind:checked={draftSettings.enableFloatingBall}
                class="h-4 w-4 rounded border-slate-300 accent-[#0F2B46] dark:accent-[#5BA4E6]"
              />
            </label>

            {#if draftSettings.enableFloatingBall}
              <div
                class="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800"
              >
                <span class="text-xs text-slate-600 dark:text-slate-300">
                  默认停靠边缘
                </span>
                <div class="grid grid-cols-4 gap-1 w-52">
                  {#each
                    [
                      ["top", "上边"],
                      ["bottom", "下边"],
                      ["left", "左边"],
                      ["right", "右边"],
                    ] as [sideCode, sideLabel] (sideCode)
                  }
                    <button
                      type="button"
                      onclick={() =>
                        setFloatingBallSide(sideCode as FloatingBallSide)
                      }
                      class="rounded-md py-1 text-[11px] font-medium transition cursor-pointer {draftSettings.floatingBallSide ===
                      sideCode
                        ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                    >
                      {sideLabel}
                    </button>
                  {/each}
                </div>
              </div>

              <div
                class="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    class="text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    悬浮球网站黑名单（{
                      draftSettings.floatingBallHiddenHosts.length
                    }）
                  </span>
                  {#if activeTabHost}
                    {#if
                      isHostHiddenForFloatingBall(
                        activeTabHost,
                        draftSettings.floatingBallHiddenHosts,
                      )
                    }
                      <button
                        type="button"
                        onclick={unblockActiveTabHost}
                        class="shrink-0 text-[11px] font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline cursor-pointer"
                      >
                        恢复当前网站
                      </button>
                    {:else}
                      <button
                        type="button"
                        onclick={blockActiveTabHost}
                        class="shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-[#1D5B96] dark:hover:text-[#5BA4E6] cursor-pointer"
                      >
                        + 加入当前网站
                      </button>
                    {/if}
                  {/if}
                </div>

                <div class="flex gap-1.5">
                  <input
                    type="text"
                    bind:value={newBlockedHost}
                    onkeydown={handleAddHostKeydown}
                    placeholder="输入域名或网址（支持 *.domain.com）"
                    class="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-[11px] font-mono outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                  />
                  <button
                    type="button"
                    onclick={addBlockedHost}
                    disabled={!normalizeBlacklistHost(newBlockedHost)}
                    class="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5] transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    添加
                  </button>
                </div>

                {#if draftSettings.floatingBallHiddenHosts.length === 0}
                  <p class="text-[11px] text-slate-400 dark:text-slate-500">
                    暂无黑名单网站
                  </p>
                {:else}
                  <ul class="max-h-48 overflow-y-auto space-y-1">
                    {#each
                      draftSettings.floatingBallHiddenHosts as host, idx (host)
                    }
                      <li
                        class="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 px-2 py-1"
                      >
                        {#if editingHostIndex === idx}
                          <input
                            type="text"
                            bind:value={editingHostValue}
                            onkeydown={(e) => handleEditHostKeydown(e, idx)}
                            aria-label="编辑黑名单域名"
                            class="flex-1 min-w-0 rounded border border-[#1D5B96] dark:border-[#5BA4E6] bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px] font-mono outline-none"
                          />
                          <button
                            type="button"
                            onclick={() => saveEditedBlockedHost(idx)}
                            class="shrink-0 text-[11px] font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline cursor-pointer"
                          >
                            确定
                          </button>
                          <button
                            type="button"
                            onclick={cancelEditBlockedHost}
                            class="shrink-0 text-[11px] text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                          >
                            取消
                          </button>
                        {:else}
                          <span
                            class="flex-1 min-w-0 truncate text-[11px] font-mono text-slate-700 dark:text-slate-200"
                            title={host}
                          >
                            {host}
                          </span>
                          <button
                            type="button"
                            onclick={() => startEditBlockedHost(idx, host)}
                            class="shrink-0 text-[11px] text-slate-500 dark:text-slate-400 hover:text-[#1D5B96] dark:hover:text-[#5BA4E6] cursor-pointer"
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            onclick={() => removeHiddenFloatingBallHost(host)}
                            class="shrink-0 text-[11px] text-red-500 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            删除
                          </button>
                        {/if}
                      </li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}
          </section>

          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5"
          >
            <label
              class="flex items-center justify-between gap-2 cursor-pointer"
            >
              <div>
                <h2 class="text-sm font-semibold">YouTube 双语字幕</h2>
                <p
                  class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400"
                >
                  在播放器控制栏 CC 旁显示双语字幕开关
                </p>
              </div>
              <input
                type="checkbox"
                bind:checked={draftSettings.enableYoutubeSubtitles}
                class="h-4 w-4 rounded border-slate-300 accent-[#0F2B46] dark:accent-[#5BA4E6]"
              />
            </label>

            <div
              class="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 {!draftSettings.enableYoutubeSubtitles
                ? 'opacity-45 pointer-events-none'
                : ''}"
            >
              <div class="space-y-1.5">
                <span
                  class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  字幕显示模式
                </span>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onclick={() =>
                      (draftSettings.subtitleDisplayMode = "bilingual")
                    }
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.subtitleDisplayMode ===
                    'bilingual'
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    双语（译文在上）
                  </button>
                  <button
                    type="button"
                    onclick={() =>
                      (draftSettings.subtitleDisplayMode = "replace")
                    }
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.subtitleDisplayMode ===
                    'replace'
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    仅显示译文
                  </button>
                </div>
              </div>

              <label
                class="flex items-center justify-between gap-2 pt-1 cursor-pointer"
              >
                <div>
                  <span
                    class="block text-[11px] font-medium text-slate-700 dark:text-slate-200"
                  >
                    自动开启双语字幕
                  </span>
                  <span
                    class="block text-[10px] text-slate-500 dark:text-slate-400"
                  >
                    默认手动点击开关，避免看每个视频自动消耗额度
                  </span>
                </div>
                <input
                  type="checkbox"
                  bind:checked={draftSettings.subtitleAutoEnable}
                  class="h-4 w-4 rounded border-slate-300 accent-[#0F2B46] dark:accent-[#5BA4E6]"
                />
              </label>
            </div>
          </section>
        {:else if activeSettingsSection === "selection"}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5"
          >
            <label
              class="flex items-center justify-between gap-2 cursor-pointer"
            >
              <div>
                <h2 class="text-sm font-semibold">划词翻译</h2>
                <p
                  class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400"
                >
                  选中网页文本时弹出“译”字按钮或直接翻译
                </p>
              </div>
              <input
                type="checkbox"
                bind:checked={draftSettings.enableSelectionPopover}
                class="h-4 w-4 rounded border-slate-300 accent-[#0F2B46] dark:accent-[#5BA4E6]"
              />
            </label>

            <div
              class="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 {!draftSettings.enableSelectionPopover
                ? 'opacity-45 pointer-events-none'
                : ''}"
            >
              <div class="space-y-1.5">
                <span
                  class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  触发方式
                </span>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onclick={() => setSelectionTriggerMode("icon")}
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.selectionTriggerMode ===
                    'icon'
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    显示“译”图标
                  </button>
                  <button
                    type="button"
                    onclick={() => setSelectionTriggerMode("instant")}
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.selectionTriggerMode ===
                    'instant'
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    选中直接翻译
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between gap-2">
                <label
                  for="selection-target-lang"
                  class="text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  目标语言
                </label>
                <select
                  id="selection-target-lang"
                  bind:value={draftSettings.selectionTargetLang}
                  class="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                >
                  {#each languages as [code, label]}
                    <option value={code}>{label}</option>
                  {/each}
                </select>
              </div>

              <div class="space-y-1.5">
                <span
                  class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  翻译风格
                </span>
                <div class="grid grid-cols-3 gap-1.5">
                  {#each styles as [code, label]}
                    <button
                      type="button"
                      onclick={() => updateSelectionStyle(code)}
                      class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {draftSettings.selectionTranslationStyle ===
                      code
                        ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
              </div>
            </div>
          </section>
        {:else if activeSettingsSection === "prompts"}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5"
          >
            <div class="flex items-start justify-between gap-2">
              <div>
                <h2 class="text-sm font-semibold">翻译提示词</h2>
                <p
                  class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400"
                >
                  自定义系统提示词与各翻译风格指令
                </p>
              </div>
              <button
                type="button"
                onclick={resetDefaultPrompts}
                class="shrink-0 text-[11px] text-slate-500 dark:text-slate-400 hover:text-[#1D5B96] dark:hover:text-[#5BA4E6] transition cursor-pointer"
              >
                恢复默认
              </button>
            </div>

            <div
              class="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <label
                  for="custom-system-prompt"
                  class="text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  系统提示词
                </label>
                <div class="flex flex-wrap items-center gap-1">
                  {#each
                    [
                      ["{{to}}", "目标语言"],
                      ["{{style}}", "风格指令"],
                      ["{{title}}", "网页标题"],
                    ] as const as [token, tokenDesc] (token)
                  }
                    <button
                      type="button"
                      onclick={() => insertPromptToken(token)}
                      title={`插入 ${tokenDesc}`}
                      class="rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-[#1D5B96] dark:text-[#7CC0F5] transition cursor-pointer"
                    >
                      {token}
                    </button>
                  {/each}
                </div>
              </div>
              <textarea
                id="custom-system-prompt"
                bind:this={systemPromptTextareaEl}
                bind:value={draftSettings.systemPrompt}
                rows="4"
                placeholder={DEFAULT_SYSTEM_PROMPT}
                class="block w-full resize-y rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs font-mono leading-relaxed outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
              ></textarea>
              <p class="text-[11px] text-slate-400 dark:text-slate-500">
                网页批量翻译会自动附加分段标记约束，无需手动编写标记。
              </p>
            </div>

            <div
              class="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <label
                  for="custom-style-prompt"
                  class="text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  风格指令（<span
                    class="font-mono text-[#1D5B96] dark:text-[#7CC0F5]"
                  >
                    {"{{style}}"}
                  </span>）
                </label>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                {#each styles as [code, label] (code)}
                  <button
                    type="button"
                    onclick={() => (editingPromptStyle = code)}
                    class="rounded-lg px-2 py-1.5 text-[11px] font-medium transition cursor-pointer {editingPromptStyle ===
                    code
                      ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
              <textarea
                id="custom-style-prompt"
                bind:value={draftSettings.stylePrompts[editingPromptStyle]}
                rows="3"
                placeholder={DEFAULT_STYLE_PROMPTS[editingPromptStyle]}
                class="block w-full resize-y rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-xs font-mono leading-relaxed outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
              ></textarea>
            </div>
          </section>
        {:else if activeSettingsSection === "rules"}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <div>
              <h2 class="text-sm font-semibold">翻译站点规则订阅</h2>
              <p class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                同步公开的 KISS / Immersive 站点规则，提升复杂网页识别准确度
              </p>
            </div>
            <div class="flex gap-1.5">
              <input
                type="url"
                bind:value={ruleUrl}
                placeholder={DEFAULT_RULES_SUBSCRIPTION_URL}
                class="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-[11px] font-mono outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
              />
              <button
                type="button"
                onclick={() => handleSyncRules()}
                disabled={syncingRules}
                class="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5] transition cursor-pointer disabled:opacity-50"
              >
                {syncingRules ? "同步中…" : "同步"}
              </button>
            </div>
            <p
              class="text-[11px] transition-colors {rulesSyncedFlash
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400 dark:text-slate-500'}"
            >
              {#if subscribedRules.rules.length > 0}
                已同步 {subscribedRules.rules.length} 条{#if
                  subscribedRules.updatedAt > 0
                }
                  · 上次同步 {formatSyncTime(subscribedRules.updatedAt)}
                {/if}
              {:else if syncingRules}
                正在同步默认规则…
              {:else}
                未同步（使用全局默认规则）
              {/if}
            </p>
            {#if syncRulesError}
              <p class="text-[11px] text-red-600 dark:text-red-400">
                {syncRulesError}
              </p>
            {/if}
          </section>
        {:else}
          <section
            class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
          >
            <div class="flex items-baseline justify-between gap-2">
              <h2 class="text-sm font-semibold">AI 服务商配置</h2>
              <span class="text-[11px] text-slate-400 dark:text-slate-500">
                蓝点表示已配置并保存
              </span>
            </div>

            <div class="flex flex-wrap gap-1.5">
              {#each draftSettings.providers as provider (provider.id)}
                <button
                  type="button"
                  onclick={() => inspectProviderTab(provider.id)}
                  class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition cursor-pointer {editingProviderId ===
                  provider.id
                    ? 'border-[#1D5B96] dark:border-[#5BA4E6] bg-[#0F2B46]/[0.06] dark:bg-[#1D5B96]/30 text-[#0F2B46] dark:text-sky-100'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5]'}"
                >
                  {#if isSavedProviderConfigured(provider.id)}
                    <span
                      class="h-1.5 w-1.5 rounded-full bg-[#1D5B96] dark:bg-[#5BA4E6]"
                      aria-hidden="true"
                    ></span>
                  {/if}
                  <span>{provider.name}</span>
                </button>
              {/each}
              <button
                type="button"
                onclick={addCustomProvider}
                class="rounded-full border border-dashed border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5] transition cursor-pointer"
              >
                + 自定义
              </button>
            </div>

            {#if draftSettings.providers[editingProviderIndex]}
              <div
                class="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800"
              >
                {#if draftSettings.providers[editingProviderIndex].builtin}
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="text-xs font-semibold">
                      {draftSettings.providers[editingProviderIndex].name}
                    </span>
                    <span
                      class="text-[10px] text-slate-400 dark:text-slate-500 truncate"
                    >
                      {getProviderHint(
                        draftSettings.providers[editingProviderIndex],
                      )}
                    </span>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    {#if
                      draftSettings.activeProviderId ===
                      draftSettings.providers[editingProviderIndex].id
                    }
                      <span
                        class="text-[10px] font-medium text-[#1D5B96] dark:text-[#5BA4E6]"
                      >
                        当前使用
                      </span>
                    {:else}
                      <button
                        type="button"
                        onclick={() => {
                          draftSettings.activeProviderId = editingProvider.id;
                        }}
                        class="text-[11px] font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline transition cursor-pointer"
                      >
                        设为当前
                      </button>
                    {/if}
                    <button
                      type="button"
                      onclick={resetBuiltinDefaults}
                      class="text-[11px] text-slate-500 dark:text-slate-400 hover:text-[#1D5B96] dark:hover:text-[#5BA4E6] transition cursor-pointer"
                      title="恢复默认协议、地址与模型（保留 API Key）"
                    >
                      恢复默认
                    </button>
                  </div>
                {:else}
                  <div class="flex items-center gap-1.5 flex-1 min-w-0">
                    <span
                      class="text-[11px] text-slate-500 dark:text-slate-400 shrink-0"
                    >
                      名称
                    </span>
                    <input
                      type="text"
                      bind:value={
                        draftSettings.providers[editingProviderIndex].name
                      }
                      onblur={() => handleTrimBlur("name")}
                      placeholder="服务商名称"
                      class="flex-1 min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-xs outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                    />
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    {#if
                      draftSettings.activeProviderId ===
                      draftSettings.providers[editingProviderIndex].id
                    }
                      <span
                        class="text-[10px] font-medium text-[#1D5B96] dark:text-[#5BA4E6]"
                      >
                        当前使用
                      </span>
                    {:else}
                      <button
                        type="button"
                        onclick={() => {
                          draftSettings.activeProviderId = editingProvider.id;
                        }}
                        class="text-[11px] font-medium text-[#1D5B96] dark:text-[#5BA4E6] hover:underline transition cursor-pointer"
                      >
                        设为当前
                      </button>
                    {/if}
                    <button
                      type="button"
                      onclick={deleteEditingProvider}
                      class="text-[11px] text-red-600 dark:text-red-400 hover:underline transition cursor-pointer"
                    >
                      删除
                    </button>
                  </div>
                {/if}
              </div>

              <div class="space-y-1">
                <span
                  class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                >
                  接口协议
                </span>
                <div class="grid grid-cols-3 gap-1">
                  {#each protocols as [code, label]}
                    <button
                      type="button"
                      onclick={() => setActiveProtocol(code)}
                      class="rounded-lg px-1.5 py-1 text-[10px] font-medium transition cursor-pointer {draftSettings
                        .providers[editingProviderIndex].protocol === code
                        ? 'bg-[#0F2B46] text-white dark:bg-[#1D5B96]/35 dark:text-sky-100 dark:ring-1 dark:ring-[#5BA4E6]/45'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                    >
                      {label}
                    </button>
                  {/each}
                </div>
              </div>

              <div class="space-y-2">
                <label class="block space-y-1">
                  <span
                    class="text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    API Base URL
                  </span>
                  <input
                    type="url"
                    bind:value={
                      draftSettings.providers[editingProviderIndex].baseUrl
                    }
                    onblur={() => handleTrimBlur("baseUrl")}
                    placeholder={
                      draftSettings.providers[editingProviderIndex].protocol ===
                      "anthropic"
                        ? "https://api.anthropic.com/v1"
                        : draftSettings.providers[editingProviderIndex]
                              .protocol === "gemini"
                          ? "https://generativelanguage.googleapis.com/v1beta"
                          : "https://api.openai.com/v1"
                    }
                    class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                  />
                </label>

                <label class="block space-y-1">
                  <span
                    class="text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    API Key
                  </span>
                  <div class="flex gap-1.5">
                    <input
                      bind:this={apiKeyInputEl}
                      type={showApiKey ? "text" : "password"}
                      bind:value={
                        draftSettings.providers[editingProviderIndex].apiKey
                      }
                      onblur={() => handleTrimBlur("apiKey")}
                      placeholder={getApiKeyPlaceholder(
                        draftSettings.providers[editingProviderIndex],
                      )}
                      autocomplete="off"
                      class="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                    />
                    <button
                      type="button"
                      onclick={() => (showApiKey = !showApiKey)}
                      class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                    >
                      {showApiKey ? "隐藏" : "显示"}
                    </button>
                  </div>
                </label>

                <div class="space-y-1">
                  <label
                    for="provider-model-input"
                    class="block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                  >
                    模型名称 (Model)
                  </label>
                  <div class="flex gap-1.5">
                    <input
                      id="provider-model-input"
                      bind:this={modelInputEl}
                      type="text"
                      bind:value={
                        draftSettings.providers[editingProviderIndex].model
                      }
                      onblur={() => handleTrimBlur("model")}
                      placeholder={
                        draftSettings.providers[editingProviderIndex].id ===
                        "magpie"
                          ? "provider/model（可点右侧获取）"
                          : draftSettings.providers[editingProviderIndex].id ===
                              "ollama"
                            ? "qwen2.5:7b（可点右侧获取）"
                            : "gpt-4o-mini"
                      }
                      class="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                    />
                    <button
                      type="button"
                      onclick={loadModelsForEditingProvider}
                      disabled={loadingModels}
                      class="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] text-slate-600 dark:text-slate-300 hover:border-[#1D5B96]/60 hover:text-[#0F2B46] dark:hover:border-[#5BA4E6]/60 dark:hover:text-[#7CC0F5] transition cursor-pointer disabled:opacity-50"
                    >
                      {loadingModels ? "获取中…" : "获取模型"}
                    </button>
                  </div>

                  {#if activeModelsList.length > 0}
                    <select
                      aria-label="选择已获取的模型"
                      value={
                        activeModelsList.includes(
                          draftSettings.providers[editingProviderIndex].model,
                        )
                          ? draftSettings.providers[editingProviderIndex].model
                          : ""
                      }
                      onchange={handleModelSelect}
                      class="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-mono outline-none focus:border-[#1D5B96] dark:focus:border-[#5BA4E6]"
                    >
                      <option value="">
                        从已获取的 {activeModelsList.length} 个模型中选择…
                      </option>
                      {#each activeModelsList as modelName}
                        <option value={modelName}>{modelName}</option>
                      {/each}
                    </select>
                  {/if}

                  {#if modelsError}
                    <p class="text-[11px] text-red-600 dark:text-red-400">
                      {modelsError}
                    </p>
                  {/if}
                </div>
              </div>
            {/if}

            <div class="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onclick={handleTestConnection}
                disabled={testing}
                class="rounded-lg border border-[#1D5B96]/25 dark:border-[#5BA4E6]/30 bg-[#0F2B46]/[0.05] dark:bg-[#1D5B96]/20 px-3 py-1.5 text-xs font-medium text-[#0F2B46] dark:text-sky-200 hover:bg-[#0F2B46]/[0.09] dark:hover:bg-[#1D5B96]/30 transition cursor-pointer disabled:opacity-50"
              >
                {testing ? "测试中…" : "测试连接"}
              </button>
            </div>

            {#if testResult}
              <div
                class="rounded-lg border p-2.5 text-xs leading-relaxed {testResult.error
                  ? 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                  : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'}"
              >
                {#if testResult.error}
                  <p class="font-medium">连接失败</p>
                  <p class="mt-0.5">{testResult.error}</p>
                {:else}
                  <p class="font-medium">
                    {testResult.isMock
                      ? "预览模式（尚未配置密钥）"
                      : `连接成功 · ${testResult.provider}`}
                  </p>
                  <p class="mt-1">{testResult.translatedText}</p>
                {/if}
              </div>
            {/if}
          </section>
        {/if}
      </div>
    </div>
  {/if}

  {#if view === "settings"}
    <footer
      class="shrink-0 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-2.5 flex items-center justify-between gap-2"
    >
      <div class="min-w-0 text-[11px]">
        {#if isSettingsDirty}
          <span
            class="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium"
          >
            <span
              class="h-1.5 w-1.5 rounded-full bg-amber-500"
              aria-hidden="true"
            ></span>
            有未保存的更改
          </span>
        {:else if savedFlash}
          <span class="font-medium text-emerald-600 dark:text-emerald-400">
            ✓ 设置已保存
          </span>
        {/if}
      </div>

      <div class="flex items-center gap-2 shrink-0">
        {#if isSettingsDirty}
          <button
            type="button"
            onclick={discardDraftSettings}
            class="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            放弃
          </button>
        {/if}
        <button
          type="button"
          onclick={handleSaveSettings}
          disabled={!isSettingsDirty || savingSettings}
          class="rounded-lg bg-[#0F2B46] dark:bg-[#1D5B96] hover:bg-[#163A5F] dark:hover:bg-[#246BB0] px-3 py-1.5 text-xs font-medium text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {savingSettings ? "保存中…" : "保存设置"}
        </button>
      </div>
    </footer>
  {/if}
</main>
